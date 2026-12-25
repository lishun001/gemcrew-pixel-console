import { guardedFetch as fetch } from '../network-guard.js?v=network1';
import { checkGuideInversions } from './guide-inversions.js?v=guide-boxes1';

const $ = id => document.getElementById(id);
let artRequests = [], artRequestRevision = null, levelsRevision = null, currentLevels = {};
const competitorSummaries = new Map();
const competitorNames = { foodhunt: 'Food Hunt', colonyflow: 'Colony Flow' };
let productionTarget = null, productionBusy = false;
let detailsRequestId = null, detailsRevision = null, detailsBusy = false;
let deleteTarget = null, deleteBusy = false;

function imageInfo(path) {
  if (/^https?:\/\//i.test(path)) {
    try { path = decodeURIComponent(new URL(path).pathname); } catch { return {}; }
  }
  const parts = (path.split(/[\\/]/).pop() || '').replace(/\.[^.]+$/, '').split('_');
  const number = index => {
    const value = Number(parts[index]);
    return parts[0] === 'pattern' && /^[1-9]\d*$/.test(parts[index] || '') && Number.isSafeInteger(value) ? value : null;
  };
  const width = number(3), height = number(4);
  return { cells: number(2), color: number(5), size: width && height ? `${width} × ${height}` : null };
}

function makeDetails(info = {}, missing = '无法识别') {
  const details = document.createElement('div');
  details.className = 'compare-details';
  updateDetails(details, info, missing);
  return details;
}

function updateDetails(details, info, missing = '无法识别') {
  details.replaceChildren();
  for (const [label, value] of [['方块数量', info.cells], ['颜色数', info.color == null ? null : `${info.color} 色`], ['图大小', info.size]]) {
    const line = document.createElement('div');
    const name = document.createElement('span');
    name.textContent = label;
    const content = document.createElement('strong');
    content.textContent = value ?? missing;
    line.append(name, content);
    details.append(line);
  }
}

function placeholder(wrap, message) {
  const text = document.createElement('span');
  text.className = 'placeholder';
  text.textContent = message;
  wrap.append(text);
}

function showMissingInfo(side, info) {
  side.querySelector('.art-request-data-warning')?.remove();
  const missing = [['方块数量', info.cells], ['颜色数', info.color], ['图大小', info.size]]
    .filter(([, value]) => value == null).map(([label]) => label);
  if (!missing.length) return;
  const note = document.createElement('p');
  note.className = 'art-request-data-warning';
  note.textContent = `缺少${missing.join('、')}：文件名未提供完整数据。`;
  side.append(note);
}

function readReferenceInfo(image, info, path) {
  const parts = (path.split(/[\\/]/).pop() || '').replace(/\.[^.]+$/, '').split('_');
  const columns = Number(parts[3]), rows = Number(parts[4]);
  if (!info.size || !Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns * rows > 1000000 ||
      columns > image.naturalWidth || rows > image.naturalHeight) return info;
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const size = Math.min(canvas.width / columns, canvas.height / rows);
  const left = (canvas.width - columns * size) / 2, top = (canvas.height - rows * size) / 2;
  let cells = 0;
  const colors = new Set();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const offset = (Math.floor(top + (row + .5) * size) * canvas.width + Math.floor(left + (column + .5) * size)) * 4;
      if (!data[offset + 3]) continue;
      cells++;
      colors.add(`${data[offset]},${data[offset + 1]},${data[offset + 2]},${data[offset + 3]}`);
    }
  }
  return { ...info, cells: info.cells ?? cells, color: info.color ?? colors.size };
}

async function setImageSource(image, path) {
  if (/^https?:\/\//i.test(path)) {
    const link = new URL(path);
    if (link.username || link.password) throw new Error('图片链接无效');
    image.referrerPolicy = 'no-referrer';
    image.src = link.href;
    return;
  }
  if (path.startsWith('/')) {
    image.src = '/levels/api/image?path=' + encodeURIComponent(path);
    return;
  }
  const response = await fetch('/levels/api/resolve-image', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: path }),
  });
  const result = await response.json();
  if (!response.ok || !result.path) throw new Error(result.error || '图片路径无法识别');
  if (image.isConnected) image.src = '/levels/api/image?path=' + encodeURIComponent(result.path);
}

function makeSide(label, path, levelId, source = null) {
  const side = document.createElement('div');
  side.className = 'compare-side';
  const title = document.createElement('div');
  title.className = 'compare-label';
  title.textContent = label;
  const imageWrap = document.createElement('div');
  imageWrap.className = 'image-wrap';
  const info = imageInfo(path);
  const competitor = source?.type === 'competitor';
  const details = makeDetails(info, competitor ? '正在读取' : path ? '无法识别' : '—');
  if (competitor) {
    const canvas = document.createElement('canvas');
    canvas.className = 'art-request-competitor-canvas';
    canvas.dataset.levelId = source.levelId;
    canvas.dataset.project = source.project ?? 'foodhunt';
    canvas.setAttribute('aria-label', `${competitorNames[canvas.dataset.project]} 第 ${source.levelId} 关美术参考图`);
    imageWrap.append(canvas);
  } else if (path) {
    const image = document.createElement('img');
    image.alt = levelId ? `${label} · 第 ${levelId} 关` : label;
    image.loading = 'lazy';
    image.onerror = () => {
      image.remove();
      placeholder(imageWrap, '图片无法读取');
    };
    if (label === '美术参考图' && (info.cells == null || info.color == null) && info.size) {
      image.onload = () => {
        try {
          const extracted = readReferenceInfo(image, info, path);
          updateDetails(details, extracted); showMissingInfo(side, extracted);
        } catch { showMissingInfo(side, info); }
      };
    }
    setImageSource(image, path).catch(() => { if (image.isConnected) image.onerror(); });
    imageWrap.append(image);
  } else {
    placeholder(imageWrap, label === '美术制作图' ? '图片暂未制作' : '未配置参考图');
  }
  side.append(title, imageWrap, details);
  if (path && !competitor) showMissingInfo(side, info);
  return side;
}

function madeImagePath(entry) {
  // A configured image awaiting revision is not a completed art deliverable.
  const review = entry?.compareReview;
  if (review?.status === 'confirmed') return typeof entry.path === 'string' ? entry.path : '';
  if (review?.status === 'modified' && typeof review.modifiedPath === 'string') return review.modifiedPath.trim();
  return '';
}

function makePair(levelId, description) {
  const pair = document.createElement('article');
  pair.className = 'card compare-pair art-request-pair';
  const heading = document.createElement('div');
  heading.className = 'compare-heading';
  const title = document.createElement('span');
  title.textContent = levelId ? `第 ${levelId} 关` : '关卡未关联';
  const gap = document.createElement('span');
  gap.className = 'art-request-delete-trigger';
  gap.setAttribute('role', 'button');
  gap.setAttribute('aria-label', '显示删除美术需求按钮');
  gap.tabIndex = 0;
  heading.append(title, gap);
  pair.append(heading);
  if (description) {
    const note = document.createElement('p');
    note.className = 'art-request-description';
    note.textContent = description;
    // Put contextual text below the image and metadata columns.
    pair.append(note);
  }
  return pair;
}

function attachDeleteAction(card, target) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'art-request-delete-button close';
  button.setAttribute('aria-label', '删除美术需求');
  button.textContent = '×';
  button.hidden = true;
  const reveal = () => {
    card.classList.add('art-request-delete-visible');
    button.hidden = false;
  };
  const gap = card.querySelector('.art-request-delete-trigger');
  gap.ondblclick = reveal;
  gap.onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); reveal(); }
  };
  button.onclick = () => {
    if (deleteBusy) return;
    deleteTarget = { ...target, card, revision: artRequestRevision, levelsRevision };
    const level = card.querySelector('.art-request-linked-level')?.textContent;
    $('art-delete-description').textContent = `确认删除${level ? level + '的' : '这条'}美术需求？`;
    $('art-delete-message').textContent = '';
    $('art-delete-refresh').hidden = true;
    $('art-delete-dialog').showModal();
  };
  card.append(button);
}

document.addEventListener('click', event => {
  if (event.target.closest('.art-request-delete-trigger, .art-request-delete-button, dialog')) return;
  for (const card of $('art-request-grid').querySelectorAll('.art-request-delete-visible')) {
    card.classList.remove('art-request-delete-visible');
    card.querySelector('.art-request-delete-button').hidden = true;
  }
});

function makeProductionSide(target, path, levelId) {
  target = { ...target, revision: artRequestRevision, levelsRevision };
  const side = makeSide('美术制作图', path, levelId);
  const wrap = side.querySelector('.image-wrap');
  const name = levelId ? `第 ${levelId} 关` : '此需求';
  const open = () => openProductionDialog({ ...target, revision: artRequestRevision, levelsRevision }, name);
  wrap.classList.add('art-production-target');
  wrap.setAttribute('role', 'button');
  wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', `${path ? '更换' : '添加'}${name}美术制作图`);
  wrap.onclick = open;
  wrap.onkeydown = event => {
    if (event.target === wrap && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(); }
  };
  return side;
}

function updateManualDetails(card, request, inactive = false) {
  const levelId = request.linkedLevelId !== undefined ? request.linkedLevelId :
    request.origin?.type === 'inversion' ? request.origin.levelId : null;
  const heading = card.querySelector('.compare-heading');
  const title = heading.querySelector('span');
  title.textContent = levelId || request.importSource === 'competitor-compare' ? '美术需求' : '关卡未关联';
  title.className = 'art-request-edit-title';
  title.setAttribute('role', 'button');
  title.tabIndex = 0;
  title.setAttribute('aria-label', `编辑${title.textContent}`);
  title.ondblclick = () => openDetailsDialog(request.id);
  title.onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openDetailsDialog(request.id);
    }
  };
  heading.querySelector('.art-request-linked-level')?.remove();
  if (levelId) {
    const linkedLevel = document.createElement('span');
    linkedLevel.className = 'art-request-linked-level';
    linkedLevel.textContent = `第 ${levelId} 关`;
    heading.append(linkedLevel);
  }
  for (const child of [...card.children]) {
    if (child.matches('.art-request-data-warning, .art-request-modification-note')) child.remove();
  }
  if (!levelId && request.importSource !== 'competitor-compare') {
    const note = document.createElement('p');
    note.className = 'art-request-data-warning';
    note.textContent = '此需求未关联 GEMCREW 关卡；制作图和状态保存在此需求中。';
    card.append(note);
  } else if (inactive) {
    const note = document.createElement('p');
    note.className = 'art-request-data-warning';
    note.textContent = '原倒挂记录已变化；此处保留原需求的参考图、制作图和提交历史。';
    card.append(note);
  }
  if (request.modificationNote) {
    const note = document.createElement('p');
    note.className = 'art-request-modification-note';
    note.textContent = request.modificationNote;
    card.append(note);
  }
  const side = card.querySelector('.compare-columns').lastElementChild;
  const wrap = side.querySelector('.image-wrap');
  const imagePath = request.production?.imagePath || '';
  const name = levelId ? `第 ${levelId} 关` : '此需求';
  const open = () => openProductionDialog({ requestId: request.id, revision: artRequestRevision, levelsRevision },
    name);
  wrap.setAttribute('aria-label', `${imagePath ? '更换' : '添加'}${name}美术制作图`);
  wrap.onclick = open;
  wrap.onkeydown = event => {
    if (event.target === wrap && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(); }
  };
  updateProductionFeedback(card, { requestId: request.id }, imagePath, request.production, levelId);
}

function updateProductionFeedback(card, target, imagePath, production, levelId) {
  const heading = card.querySelector('.compare-heading');
  heading.querySelector('.art-production-review')?.remove();
  const status = production?.status || (imagePath ? 'confirmed' : 'working');
  card.dataset.status = status;
  const name = levelId ? `第 ${levelId} 关` : '此需求';
  const label = { confirmed: '已完成', revision: '待修改', working: '制作中' }[status];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `compare-review-button art-production-review ${status}`;
  button.textContent = { confirmed: '✓', revision: '改', working: '✎' }[status];
  button.setAttribute('aria-label', `${name} · ${label}，查看需求反馈`);
  button.title = button.getAttribute('aria-label');
  button.onclick = () => openFeedbackDialog({ ...target, revision: artRequestRevision, levelsRevision }, imagePath, production, name);
  heading.append(button);
  const side = card.querySelector('.compare-columns').lastElementChild;
  side.querySelector('.art-production-note')?.remove();
  if (status === 'revision' && production?.note) {
    const note = document.createElement('p');
    note.className = 'art-production-note';
    note.textContent = `待修改：${production.note}`;
    side.append(note);
  }
}

function makeManualRequest(request, inactive = false) {
  const levelId = request.linkedLevelId !== undefined ? request.linkedLevelId :
    request.origin?.type === 'inversion' ? request.origin.levelId : null;
  const card = makePair(levelId, request.description);
  card.dataset.requestId = request.id;
  card.dataset.inactive = String(inactive);
  const source = request.image;
  const columns = document.createElement('div');
  columns.className = 'compare-columns';
  columns.append(makeSide('美术参考图', source.type === 'nas' ? source.path : '', null, source),
    makeProductionSide({ requestId: request.id }, request.production?.imagePath || '', levelId));
  card.insertBefore(columns, card.querySelector('.art-request-description'));
  updateManualDetails(card, request, inactive);
  attachDeleteAction(card, { requestId: request.id });
  return card;
}

function sameRequestMedia(previous, next) {
  const content = ({ linkedLevelId, modificationNote, production, ...rest }) =>
    JSON.stringify({ ...rest, imagePath: production?.imagePath || '' });
  return previous.length === next.length && previous.every((request, index) => content(request) === content(next[index]));
}

function updateRequests(items, revision) {
  const updateInPlace = sameRequestMedia(artRequests, items);
  artRequests = items;
  artRequestRevision = revision;
  if (updateInPlace) {
    const requestsById = new Map(items.map(request => [request.id, request]));
    for (const card of $('art-request-grid').querySelectorAll('[data-request-id]')) {
      updateManualDetails(card, requestsById.get(card.dataset.requestId), card.dataset.inactive === 'true');
    }
    applyStatusFilter();
  } else {
    render(currentLevels, checkGuideInversions(currentLevels).inversions);
  }
}

async function openDetailsDialog(requestId) {
  if (detailsBusy) return;
  detailsBusy = true;
  try {
    const response = await fetch('/levels/api/art-requests', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
    const items = await response.json();
    const item = items.find(item => item.id === requestId);
    if (!item || item.deletedAt) throw new Error('这条美术需求已不存在，请刷新页面。');
    detailsRevision = response.headers.get('ETag');
    if (!detailsRevision) throw new Error('无法读取需求版本，请刷新页面后重试。');
    detailsRequestId = requestId;
    const levelId = item.linkedLevelId !== undefined ? item.linkedLevelId :
      item.origin?.type === 'inversion' ? item.origin.levelId : null;
    $('art-details-level-id').value = levelId ?? '';
    $('art-details-note').value = item.modificationNote || '';
    $('art-details-message').textContent = '';
    $('art-details-dialog').showModal();
  } catch (error) {
    $('art-request-error').textContent = error.message || '无法打开需求编辑窗口。';
    $('art-request-error').hidden = false;
  } finally {
    detailsBusy = false;
  }
}

$('art-details-close').onclick = $('art-details-cancel').onclick = () => {
  if (!detailsBusy) $('art-details-dialog').close();
};
$('art-details-dialog').oncancel = event => { if (detailsBusy) event.preventDefault(); };
$('art-details-form').onsubmit = async event => {
  event.preventDefault();
  if (detailsBusy) return;
  const rawId = $('art-details-level-id').value.trim();
  const levelId = rawId ? Number(rawId) : null;
  if (rawId && (!/^\d+$/.test(rawId) || !Number.isInteger(levelId) || levelId < 1 || levelId > 1500)) {
    $('art-details-message').textContent = '关联关卡请填写 1～1500 的整数或留空。';
    return;
  }
  detailsBusy = true;
  const controls = [...$('art-details-form').elements];
  for (const control of controls) control.disabled = true;
  $('art-details-message').textContent = '正在保存需求信息…';
  try {
    const response = await fetch('/levels/api/art-requests/details', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': detailsRevision },
      body: JSON.stringify({ requestId: detailsRequestId, levelId, modificationNote: $('art-details-note').value.trim() }),
    });
    const items = await response.json();
    if (!response.ok) throw new Error(items.error || '保存失败，请重试。');
    updateRequests(items, response.headers.get('ETag'));
    $('art-request-error').hidden = true;
    $('art-details-dialog').close();
  } catch (error) {
    $('art-details-message').textContent = error.message || '保存失败，请重试。';
  } finally {
    detailsBusy = false;
    for (const control of controls) control.disabled = false;
  }
};

function makeAddCard() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'art-request-add-card';
  button.setAttribute('aria-label', '添加美术需求');
  const icon = document.createElement('span');
  icon.className = 'art-request-add-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '+';
  const label = document.createElement('strong');
  label.textContent = '添加美术需求';
  button.append(icon, label);
  button.onclick = openAddDialog;
  return button;
}

async function getCompetitorSummary(project = 'foodhunt') {
  if (!competitorSummaries.has(project)) {
    const response = await fetch('/levels/api/competitor-data/summary?' + new URLSearchParams({ project }), { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法读取竞品关卡。');
    if (!Array.isArray(data.levels) || !data.palette || !data.revision) throw new Error('竞品关卡摘要格式异常。');
    competitorSummaries.set(project, data);
  }
  return competitorSummaries.get(project);
}

function drawCompetitorCanvas(canvas, level, pixels, summary) {
  canvas.width = level.width;
  canvas.height = level.height;
  const context = canvas.getContext('2d');
  for (const [pixel, color] of pixels) {
    context.fillStyle = summary.palette[color] || '#777';
    context.fillRect(pixel % level.width, level.height - 1 - Math.floor(pixel / level.width), 1, 1);
  }
}

async function loadCompetitorCanvases(canvases, project = 'foodhunt') {
  if (!canvases.length) return;
  const summary = await getCompetitorSummary(project);
  const byId = new Map(summary.levels.map(level => [Number(level.id), level]));
  for (const canvas of canvases) {
    const side = canvas.closest('.compare-side'), level = byId.get(Number(canvas.dataset.levelId));
    if (!side) continue;
    const valid = value => Number.isSafeInteger(value) && value > 0 ? value : null;
    const info = level ? { cells: valid(level.active), color: valid(level.colors), size: valid(level.width) && valid(level.height) ? `${level.width} × ${level.height}` : null } : {};
    updateDetails(side.querySelector('.compare-details'), info);
    showMissingInfo(side, info);
    if (side.querySelector('.art-request-data-warning')) side.querySelector('.art-request-data-warning').textContent = '竞品目录缺少方块数量、颜色数或图大小，请检查参考关卡数据。';
  }
  for (let start = 0; start < canvases.length; start += 64) {
    const batch = canvases.slice(start, start + 64);
    const params = new URLSearchParams({ revision: summary.revision, project });
    for (const canvas of batch) params.append('id', canvas.dataset.levelId);
    const response = await fetch('/levels/api/competitor-data/previews?' + params);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法读取竞品图片。');
    const previews = new Map(data);
    for (const canvas of batch) {
      const id = Number(canvas.dataset.levelId);
      const level = byId.get(id);
      const pixels = previews.get(id);
      if (!canvas.isConnected) continue;
      if (level && pixels) drawCompetitorCanvas(canvas, level, pixels, summary);
      else {
        canvas.hidden = true;
        const message = document.createElement('span');
        message.className = 'placeholder';
        message.textContent = '竞品图片无法读取';
        canvas.after(message);
      }
    }
  }
}

let previewObserver;
function originKey(origin) {
  return JSON.stringify([origin.type, origin.levelId, origin.guideId, origin.mechanism, origin.levelPath, origin.referencePath]);
}
function render(levels, demands) {
  previewObserver?.disconnect();
  const grid = $('art-request-grid');
  const fragment = document.createDocumentFragment();
  const displayed = new Set();
  const savedByOrigin = new Map(artRequests.filter(request => request.origin).map(request => [originKey(request.origin), request]));
  for (const demand of demands) {
    const entry = levels[demand.id];
    const guideEntry = levels[demand.guideId];
    const guidePath = typeof guideEntry === 'string' ? guideEntry : guideEntry?.path || '';
    const origin = { type: 'inversion', levelId: demand.id, guideId: demand.guideId, mechanism: demand.mechanism,
      levelPath: typeof entry === 'string' ? entry : entry?.path || '', referencePath: guidePath };
    const saved = savedByOrigin.get(originKey(origin));
    if (saved) {
      displayed.add(saved.id);
      if (!saved.appliedAt && !saved.deletedAt) fragment.append(makeManualRequest(saved));
      continue;
    }
    const pair = makePair(demand.id, `${demand.mechanism} · 美术参考：第 ${demand.guideId} 关`);
    const columns = document.createElement('div');
    columns.className = 'compare-columns';
    columns.append(makeSide('美术参考图', guidePath, demand.guideId),
      makeProductionSide({ origin }, madeImagePath(entry), demand.id));
    pair.insertBefore(columns, pair.querySelector('.art-request-description'));
    updateProductionFeedback(pair, { origin }, madeImagePath(entry), null, demand.id);
    attachDeleteAction(pair, { origin });
    fragment.append(pair);
  }
  for (const request of artRequests) if (!request.appliedAt && !request.deletedAt && !displayed.has(request.id)) fragment.append(makeManualRequest(request, request.origin?.type === 'inversion'));
  fragment.append(makeAddCard());
  grid.replaceChildren(fragment);
  applyStatusFilter();
  previewObserver = new IntersectionObserver(entries => {
    const canvases = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);
    for (const canvas of canvases) previewObserver.unobserve(canvas);
    const groups = new Map();
    for (const canvas of canvases) {
      const project = canvas.dataset.project;
      if (!groups.has(project)) groups.set(project, []);
      groups.get(project).push(canvas);
    }
    for (const [project, group] of groups) loadCompetitorCanvases(group, project).catch(error => {
      for (const canvas of group) {
        if (!canvas.isConnected) continue;
        const side = canvas.closest('.compare-side');
        placeholder(canvas.parentElement, '竞品图片无法读取');
        canvas.remove();
        if (side && !competitorSummaries.has(project)) updateDetails(side.querySelector('.compare-details'), {});
      }
      $('art-request-error').textContent = error.message || '无法读取竞品图片和关卡信息。';
      $('art-request-error').hidden = false;
    });
  }, { rootMargin: '200px' });
  for (const canvas of grid.querySelectorAll('.art-request-competitor-canvas')) previewObserver.observe(canvas);
}

function applyStatusFilter() {
  const status = $('art-status-filter').value;
  const cards = [...$('art-request-grid').querySelectorAll('.art-request-pair')];
  let visible = 0;
  for (const card of cards) {
    card.hidden = Boolean(status && card.dataset.status !== status);
    if (!card.hidden) visible++;
  }
  $('art-request-count').textContent = status ? `${visible} / ${cards.length} 项` : `${cards.length} 项`;
  $('art-filter-empty').hidden = !status || visible > 0;
}

$('art-status-filter').onchange = applyStatusFilter;

$('art-delete-close').onclick = $('art-delete-cancel').onclick = () => {
  if (!deleteBusy) $('art-delete-dialog').close();
};
$('art-delete-dialog').oncancel = event => { if (deleteBusy) event.preventDefault(); };
$('art-delete-refresh').onclick = () => { $('art-delete-dialog').close(); load(); };
$('art-delete-form').onsubmit = async event => {
  event.preventDefault();
  if (deleteBusy || !deleteTarget) return;
  deleteBusy = true;
  const target = deleteTarget;
  const controls = [...$('art-delete-form').elements];
  for (const control of controls) control.disabled = true;
  $('art-delete-message').textContent = '正在删除美术需求…';
  try {
    const response = await fetch('/levels/api/art-requests/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': target.revision || '', 'X-Levels-If-Match': target.levelsRevision || '' },
      body: JSON.stringify({ requestId: target.requestId, origin: target.origin }),
    });
    const items = await response.json();
    if (response.status === 409 || response.status === 404) $('art-delete-refresh').hidden = false;
    if (!response.ok) throw new Error(items.error || '删除失败，请重试。');
    artRequests = items;
    artRequestRevision = response.headers.get('ETag');
    target.card.remove();
    applyStatusFilter();
    $('art-delete-dialog').close();
    deleteTarget = null;
  } catch (error) {
    $('art-delete-message').textContent = error.message || '删除失败，请重试。';
  } finally {
    deleteBusy = false;
    for (const control of controls) control.disabled = false;
  }
};

function updateSourceFields() {
  const source = document.querySelector('input[name="art-request-source"]:checked').value;
  const useNas = source === 'nas';
  $('art-request-nas-wrap').hidden = !useNas;
  $('art-request-image-path').disabled = !useNas;
  $('art-request-image-path').required = useNas;
  $('art-request-competitor-wrap').hidden = useNas;
  $('art-request-competitor-id').disabled = useNas;
  $('art-request-competitor-id').required = !useNas;
  $('art-request-competitor-preview').hidden = useNas;
  if (!useNas) loadCompetitorOptions().catch(error => {
    $('art-request-status').textContent = error.message || '无法读取竞品关卡。';
  });
}

async function loadCompetitorOptions() {
  const select = $('art-request-competitor-id');
  if (select.options.length > 1) return;
  const summary = await getCompetitorSummary();
  const options = summary.levels.map(level => new Option(`第 ${level.id} 关`, String(level.id)));
  select.replaceChildren(new Option('请选择竞品关卡', ''), ...options);
  select.disabled = false;
}

async function updateCompetitorSelection() {
  const preview = $('art-request-competitor-preview');
  preview.replaceChildren();
  const id = Number($('art-request-competitor-id').value);
  if (!id) {
    preview.hidden = true;
    return;
  }
  preview.hidden = false;
  const status = document.createElement('span');
  status.className = 'placeholder';
  status.textContent = '正在读取竞品图片…';
  preview.append(status);
  try {
    const summary = await getCompetitorSummary();
    const level = summary.levels.find(item => Number(item.id) === id);
    if (!level) throw new Error('找不到该竞品关卡。');
    const params = new URLSearchParams({ revision: summary.revision, id: String(id) });
    const response = await fetch('/levels/api/competitor-data/previews?' + params);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法读取竞品图片。');
    const canvas = document.createElement('canvas');
    canvas.className = 'art-request-preview-canvas';
    drawCompetitorCanvas(canvas, level, data[0][1], summary);
    preview.replaceChildren(canvas);
  } catch (error) {
    status.textContent = error.message || '无法读取竞品图片。';
  }
}

async function openAddDialog() {
  $('art-request-form').reset();
  $('art-request-status').textContent = '';
  $('art-request-competitor-id').replaceChildren(new Option('请选择竞品关卡', ''));
  $('art-request-competitor-id').disabled = true;
  $('art-request-competitor-preview').replaceChildren();
  $('art-request-competitor-preview').hidden = true;
  try {
    const response = await fetch('/levels/api/art-requests', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
    artRequests = await response.json();
    artRequestRevision = response.headers.get('ETag');
    render(currentLevels, checkGuideInversions(currentLevels).inversions);
    updateSourceFields();
    $('art-request-dialog').showModal();
  } catch (error) {
    $('art-request-error').textContent = error.message || '无法打开美术需求添加窗口。';
    $('art-request-error').hidden = false;
  }
}

document.querySelectorAll('input[name="art-request-source"]').forEach(input => {
  input.addEventListener('change', updateSourceFields);
});
$('art-request-competitor-id').addEventListener('change', updateCompetitorSelection);
$('art-request-close').onclick = $('art-request-cancel').onclick = () => $('art-request-dialog').close();
$('art-request-form').onsubmit = async event => {
  event.preventDefault();
  const sourceType = document.querySelector('input[name="art-request-source"]:checked').value;
  const submit = $('art-request-submit');
  const body = {
    sourceType,
    imagePath: $('art-request-image-path').value.trim(),
    competitorLevelId: $('art-request-competitor-id').value,
    description: $('art-request-description').value.trim(),
  };
  submit.disabled = true;
  $('art-request-status').textContent = '正在添加美术需求…';
  try {
    const response = await fetch('/levels/api/art-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': artRequestRevision || '' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '添加美术需求失败。');
    artRequests = data;
    artRequestRevision = response.headers.get('ETag');
    $('art-request-dialog').close();
    $('art-request-error').hidden = true;
    render(currentLevels, checkGuideInversions(currentLevels).inversions);
  } catch (error) {
    $('art-request-status').textContent = error.message || '添加失败，请重试。';
  } finally {
    submit.disabled = false;
  }
};

function openProductionDialog(target, name) {
  if (productionBusy) return;
  productionTarget = target;
  $('art-production-title').textContent = `${name} · 美术提交`;
  $('art-production-path').value = '';
  $('art-production-message').textContent = '';
  $('art-production-refresh').hidden = true;
  $('art-production-dialog').showModal();
}

function openFeedbackDialog(target, path, production, name) {
  if (productionBusy) return;
  productionTarget = target;
  $('art-feedback-title').textContent = `${name} · 需求反馈`;
  $('art-feedback-path').value = path;
  $('art-feedback-note').value = '';
  const status = production?.status || (path ? 'confirmed' : 'working');
  $('art-feedback-current').textContent = `当前状态：${{ confirmed: '已完成', revision: '待修改', working: '制作中' }[status]}`;
  document.querySelectorAll('input[name="art-feedback-status"]').forEach(input => {
    input.checked = input.value === status;
  });
  $('art-feedback-message').textContent = '';
  $('art-feedback-refresh').hidden = true;
  const list = $('art-feedback-history-list');
  list.replaceChildren();
  const history = production?.history || [];
  for (let index = history.length - 1; index >= 0; index--) {
    const record = history[index];
    const feedback = record.action === 'feedback' || (!record.action &&
      ((index > 0 && record.imagePath === history[index - 1].imagePath) || (record.status === 'revision' && record.note)));
    const item = document.createElement('li');
    const time = document.createElement('strong');
    time.textContent = `${new Date(record.time).toLocaleString()} · ${feedback ? '提出修改意见' : '提交制作图'} · ${{ confirmed: '已完成', revision: '待修改', working: '制作中' }[record.status] || '制作中'}`;
    item.append(time);
    if (!feedback) {
      const image = document.createElement('div');
      image.textContent = `制作图：${record.imagePath || '尚未提交'}`;
      item.append(image);
    }
    const note = document.createElement('div');
    note.textContent = record.note || (feedback ? '未填写修改意见' : '未填写评论');
    item.append(note);
    list.append(item);
  }
  $('art-feedback-history-empty').hidden = list.children.length > 0;
  $('art-feedback-history').open = true;
  $('art-feedback-dialog').showModal();
}

$('art-feedback-apply').onclick = async () => {
  if (productionBusy || !productionTarget) return;
  const target = productionTarget;
  if (!target.requestId) {
    $('art-feedback-message').textContent = '请先提交美术制作图。';
    return;
  }
  productionBusy = true;
  const controls = [...$('art-feedback-form').elements];
  for (const control of controls) control.disabled = true;
  $('art-feedback-message').textContent = '正在应用制作图…';
  try {
    const response = await fetch('/levels/api/art-requests/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': target.revision || '', 'X-Levels-If-Match': target.levelsRevision || '' },
      body: JSON.stringify({ requestId: target.requestId }),
    });
    const data = await response.json();
    if (response.status === 409) $('art-feedback-refresh').hidden = false;
    if (!response.ok) throw new Error(data.error || '应用失败，请重试。');
    currentLevels = data.levels;
    levelsRevision = response.headers.get('ETag');
    artRequests = data.requests;
    artRequestRevision = response.headers.get('X-Art-Requests-ETag');
    for (const card of $('art-request-grid').querySelectorAll('[data-request-id]')) {
      if (card.dataset.requestId === target.requestId) card.remove();
    }
    applyStatusFilter();
    $('art-feedback-dialog').close();
    productionTarget = null;
  } catch (error) {
    $('art-feedback-message').textContent = error.message || '应用失败，请重试。';
  } finally {
    productionBusy = false;
    for (const control of controls) control.disabled = false;
  }
};

for (const mode of ['production', 'feedback']) {
  const prefix = `art-${mode}`;
  $(`${prefix}-close`).onclick = $(`${prefix}-cancel`).onclick = () => {
    if (!productionBusy) $(`${prefix}-dialog`).close();
  };
  $(`${prefix}-dialog`).oncancel = event => { if (productionBusy) event.preventDefault(); };
  $(`${prefix}-refresh`).onclick = () => { $(`${prefix}-dialog`).close(); load(); };
  $(`${prefix}-form`).onsubmit = async event => {
    event.preventDefault();
    if (productionBusy || !productionTarget) return;
    const target = productionTarget;
    const feedback = mode === 'feedback';
    const body = {
      requestId: target.requestId, origin: target.origin,
      action: feedback ? 'feedback' : 'submit',
      imagePath: $(`${prefix}-path`).value.trim(),
      status: feedback ? document.querySelector('input[name="art-feedback-status"]:checked')?.value || 'working' : 'confirmed',
      note: feedback ? $('art-feedback-note').value.trim() : '',
    };
    if (!feedback && !body.imagePath) {
      $(`${prefix}-message`).textContent = '请填写制作图链接或 NAS 图片路径。';
      return;
    }
    productionBusy = true;
    const controls = [...$(`${prefix}-form`).elements];
    for (const control of controls) control.disabled = true;
    $(`${prefix}-message`).textContent = feedback ? '正在保存需求反馈…' : '正在提交制作图…';
    try {
      const response = await fetch('/levels/api/art-requests/production', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': target.revision || '', 'X-Levels-If-Match': target.levelsRevision || '' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (response.status === 409) $(`${prefix}-refresh`).hidden = false;
      if (!response.ok) throw new Error(data.error || '保存失败，请重试。');
      updateRequests(data, response.headers.get('ETag'));
      $(`${prefix}-dialog`).close();
    } catch (error) {
      $(`${prefix}-message`).textContent = error.message || '保存失败，请检查服务连接后重试。';
    } finally {
      productionBusy = false;
      for (const control of controls) control.disabled = false;
    }
  };
}

async function load() {
  try {
    const [levelsResponse, requestsResponse] = await Promise.all([
      fetch('/levels/api/levels', { cache: 'no-store' }),
      fetch('/levels/api/art-requests', { cache: 'no-store' }),
    ]);
    if (!levelsResponse.ok || !requestsResponse.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
    const [levels, requests] = await Promise.all([levelsResponse.json(), requestsResponse.json()]);
    currentLevels = levels;
    levelsRevision = levelsResponse.headers.get('ETag');
    artRequests = requests;
    artRequestRevision = requestsResponse.headers.get('ETag');
    const { inversions } = checkGuideInversions(levels);
    render(levels, inversions);
  } catch (error) {
    $('art-request-count').textContent = '读取失败';
    $('art-request-error').textContent = error.message || '无法读取美术需求。';
    $('art-request-error').hidden = false;
  }
}

load();
