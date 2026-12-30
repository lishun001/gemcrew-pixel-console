import { guardedFetch as fetch } from '../network-guard.js?v=network2';
import { checkGuideInversions } from './guide-inversions.js?v=guide-boxes1';
import { competitorPreviews, drawCompetitorCanvas } from './competitor-preview.js';
import { makeSide, placeholder, showMissingInfo, updateDetails } from './art-request-images.js?v=reference-upload1';
import { renderCards } from './render-cards.js';

const $ = id => document.getElementById(id);
let artRequests = [], artRequestRevision = null, levelsRevision = null, currentLevels = {};
let requestsById = new Map(), requestRows = [];
const cardRows = new WeakMap();
let competitorSelectionVersion = 0;
let productionTarget = null, productionBusy = false;
let detailsRequestId = null, detailsRevision = null, detailsBusy = false;
let deleteTarget = null, deleteBusy = false;
let batchRevision = null, batchBusy = false;
let addBusy = false;
const batchUploads = new Map();

function makeReferenceUpload(setBusy, onSelectionChange = () => {}) {
  const element = document.createElement('div');
  element.className = 'art-reference-upload';
  const actions = document.createElement('div');
  actions.className = 'art-reference-actions';
  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'secondary';
  choose.textContent = '上传参考图';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif';
  input.hidden = true;
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'secondary';
  clear.textContent = '清除选择';
  clear.hidden = true;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'secondary';
  retry.textContent = '重新上传';
  retry.hidden = true;
  const help = document.createElement('p');
  help.className = 'form-help';
  help.textContent = '支持 PNG、JPG、WebP、GIF，单张最大 10 MB。保存需求后存入 NAS 的美术需求参考图目录。';
  const name = document.createElement('p');
  name.className = 'art-reference-file-name';
  name.hidden = true;
  const preview = document.createElement('img');
  preview.className = 'art-reference-preview';
  preview.alt = '所选美术参考图预览';
  preview.hidden = true;
  const status = document.createElement('p');
  status.className = 'form-help art-reference-upload-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  actions.append(choose, input, clear, retry);
  element.append(actions, help, name, preview, status);
  let file = null, uploadId = '', objectUrl = '';

  function reset() {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
    file = null;
    uploadId = '';
    input.value = '';
    preview.removeAttribute('src');
    preview.hidden = true;
    name.textContent = '';
    name.hidden = true;
    status.textContent = '';
    choose.textContent = '上传参考图';
    clear.hidden = true;
    retry.hidden = true;
  }

  async function upload() {
    if (!file) return;
    onSelectionChange();
    uploadId = '';
    retry.hidden = true;
    const contentTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
    const extension = file.name.split('.').pop().toLowerCase();
    const contentType = contentTypes[extension];
    if (!contentType || (file.type && file.type !== contentType)) {
      status.textContent = '请选择 PNG、JPG、WebP 或 GIF 图片。';
      return;
    }
    if (!file.size || file.size > 10 * 1024 * 1024) {
      status.textContent = '请选择大小为 1 字节至 10 MB 的图片。';
      return;
    }
    setBusy(true);
    status.textContent = '正在上传参考图…';
    try {
      const response = await fetch('/levels/api/art-requests/reference-upload', {
        method: 'POST',
        headers: { 'Content-Type': contentType, 'X-File-Name': encodeURIComponent(file.name) },
        body: file,
      });
      const data = await response.json();
      if (!response.ok || !data.uploadId) throw new Error(data.error || '参考图上传失败，请重试。');
      uploadId = data.uploadId;
      status.textContent = '参考图已上传，保存需求后生效。';
    } catch (error) {
      status.textContent = error.message || '参考图上传失败，请重试。';
      retry.hidden = false;
    } finally {
      setBusy(false);
    }
  }

  choose.onclick = () => input.click();
  clear.onclick = () => {
    onSelectionChange();
    reset();
  };
  retry.onclick = upload;
  input.onchange = async () => {
    const selected = input.files?.[0];
    if (!selected) return;
    reset();
    file = selected;
    objectUrl = URL.createObjectURL(file);
    preview.src = objectUrl;
    preview.hidden = false;
    name.textContent = file.name;
    name.hidden = false;
    choose.textContent = '更换参考图';
    clear.hidden = false;
    await upload();
  };

  return {
    element,
    reset,
    get uploadId() { return uploadId; },
    get hasFile() { return Boolean(file); },
    allowRetry() { retry.hidden = !file; },
    setDisabled(disabled) {
      for (const control of actions.children) control.disabled = disabled;
    },
  };
}

const singleUpload = makeReferenceUpload(setAddBusy, () => { $('art-request-status').textContent = ''; });
$('art-request-upload-wrap').append(singleUpload.element);

function setRequestRecords(items, revision) {
  artRequests = items;
  artRequestRevision = revision;
  requestsById = new Map(items.map(request => [request.id, request]));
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
  title.textContent = request.batchId ? `本批第 ${request.batchIndex} 关` :
    levelId || request.importSource === 'competitor-compare' ? '美术需求' : '关卡未关联';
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
  card.querySelector('.art-request-batch-theme')?.remove();
  if (request.batchTheme) {
    const theme = document.createElement('p');
    theme.className = 'art-request-batch-theme';
    theme.textContent = request.batchTheme;
    card.insertBefore(theme, card.querySelector('.compare-columns'));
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
  columns.append(makeSide('美术参考图', source?.type === 'nas' ? source.path : '', null, source),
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
  setRequestRecords(items, revision);
  if (updateInPlace) {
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

const competitorMetadataReady = new WeakSet();

async function loadCompetitorCanvases(canvases, project = 'foodhunt') {
  if (!canvases.length) return;
  const summary = await competitorPreviews.getSummary(project);
  const current = canvases.filter(canvas => canvas.isConnected);
  for (const canvas of current) {
    const side = canvas.closest('.compare-side');
    const level = summary.byId.get(Number(canvas.dataset.levelId));
    if (!side) continue;
    const valid = value => Number.isSafeInteger(value) && value > 0 ? value : null;
    const info = level ? { cells: valid(level.active), color: valid(level.colors), size: valid(level.width) && valid(level.height) ? `${level.width} × ${level.height}` : null } : {};
    updateDetails(side.querySelector('.compare-details'), info);
    competitorMetadataReady.add(canvas);
    showMissingInfo(side, info);
    if (side.querySelector('.art-request-data-warning')) side.querySelector('.art-request-data-warning').textContent = '竞品目录缺少方块数量、颜色数或图大小，请检查参考关卡数据。';
  }
  const previews = await competitorPreviews.getPixels(summary, current.map(canvas => canvas.dataset.levelId));
  for (const canvas of current) {
    if (!canvas.isConnected) continue;
    const id = Number(canvas.dataset.levelId);
    const level = summary.byId.get(id), pixels = previews.get(id);
    if (level && pixels) drawCompetitorCanvas(canvas, level, pixels, summary.palette);
    else {
      canvas.hidden = true;
      placeholder(canvas.parentElement, '竞品图片无法读取');
    }
  }
}

function showCompetitorPreviewFailure(canvas) {
  if (!canvas.isConnected) return;
  const side = canvas.closest('.compare-side');
  if (side && !competitorMetadataReady.has(canvas)) {
    updateDetails(side.querySelector('.compare-details'), {});
  }
  placeholder(canvas.parentElement, '竞品图片无法读取');
  canvas.remove();
}

let previewObserver;
let initialRender = true;
function originKey(origin) {
  return JSON.stringify([origin.type, origin.levelId, origin.guideId, origin.mechanism, origin.levelPath, origin.referencePath]);
}
function buildRequestRows(levels, demands) {
  const rows = [], displayed = new Set();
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
      if (!saved.appliedAt && !saved.deletedAt) rows.push({ requestId: saved.id, inactive: false });
    } else rows.push({ demand, entry, guidePath, origin });
  }
  for (const request of artRequests) {
    if (!request.appliedAt && !request.deletedAt && !displayed.has(request.id)) {
      rows.push({ requestId: request.id, inactive: request.origin?.type === 'inversion' });
    }
  }
  return rows;
}

function rowIsActive(row) {
  if (row.removed) return false;
  if (!row.requestId) return true;
  const request = requestsById.get(row.requestId);
  return request && !request.appliedAt && !request.deletedAt;
}

function rowStatus(row) {
  if (!row.requestId) return madeImagePath(row.entry) ? 'confirmed' : 'working';
  const production = requestsById.get(row.requestId)?.production;
  return production?.status || (production?.imagePath ? 'confirmed' : 'working');
}

function makeRequestCard(row) {
  if (!rowIsActive(row)) return null;
  if (row.requestId) return makeManualRequest(requestsById.get(row.requestId), row.inactive);
  const { demand, entry, guidePath, origin } = row;
  const pair = makePair(demand.id, `${demand.mechanism} · 美术参考：第 ${demand.guideId} 关`);
  const columns = document.createElement('div');
  columns.className = 'compare-columns';
  columns.append(makeSide('美术参考图', guidePath, demand.guideId),
    makeProductionSide({ origin }, madeImagePath(entry), demand.id));
  pair.insertBefore(columns, pair.querySelector('.art-request-description'));
  updateProductionFeedback(pair, { origin }, madeImagePath(entry), null, demand.id);
  attachDeleteAction(pair, { origin });
  return pair;
}

function render(levels, demands) {
  previewObserver?.disconnect();
  const grid = $('art-request-grid');
  requestRows = buildRequestRows(levels, demands);
  const currentObserver = new IntersectionObserver(entries => {
    if (previewObserver !== currentObserver) return;
    const canvases = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);
    for (const canvas of canvases) currentObserver.unobserve(canvas);
    const groups = new Map();
    for (const canvas of canvases) {
      const project = canvas.dataset.project;
      if (!groups.has(project)) groups.set(project, []);
      groups.get(project).push(canvas);
    }
    for (const [project, group] of groups) loadCompetitorCanvases(group, project).catch(error => {
      if (previewObserver !== currentObserver) return;
      for (const canvas of group) showCompetitorPreviewFailure(canvas);
      $('art-request-error').textContent = error.message || '无法读取竞品图片和关卡信息。';
      $('art-request-error').hidden = false;
    });
  }, { rootMargin: '200px' });
  previewObserver = currentObserver;
  renderCards(grid, [...requestRows, { add: true }], row => {
    if (row.add) return makeAddCard();
    const card = makeRequestCard(row);
    if (!card) return null;
    cardRows.set(card, row);
    const filter = $('art-status-filter').value;
    card.hidden = Boolean(filter && card.dataset.status !== filter);
    for (const canvas of card.querySelectorAll('.art-request-competitor-canvas')) currentObserver.observe(canvas);
    return card;
  }, { progressive: true, preserveScroll: !initialRender, initial: initialRender });
  initialRender = false;
  applyStatusFilter();
}

function applyStatusFilter() {
  const status = $('art-status-filter').value;
  for (const card of $('art-request-grid').querySelectorAll('.art-request-pair')) {
    card.hidden = Boolean(status && card.dataset.status !== status);
  }
  const rows = requestRows.filter(rowIsActive);
  const visible = status ? rows.filter(row => rowStatus(row) === status).length : rows.length;
  $('art-request-count').textContent = status ? `${visible} / ${rows.length} 项` : `${rows.length} 项`;
  $('art-filter-empty').hidden = !status || visible > 0;
}

$('art-status-filter').onchange = applyStatusFilter;

function updateBatchSource(entry) {
  const useUpload = entry.querySelector('input[name^="art-batch-source-"]:checked').value === 'upload';
  const path = entry.querySelector('.art-batch-path');
  entry.querySelector('.art-batch-path-wrap').hidden = useUpload;
  path.disabled = batchBusy || entry.hidden || useUpload;
  const upload = batchUploads.get(entry);
  upload.element.hidden = !useUpload;
  upload.setDisabled(batchBusy || entry.hidden || !useUpload);
}

function updateBatchEntries() {
  const number = $('art-batch-count').valueAsNumber;
  const count = Number.isInteger(number) && number >= 1 && number <= 12 ? number : 0;
  const container = $('art-batch-entries');
  for (let index = container.children.length + 1; index <= count; index++) {
    const entry = document.createElement('fieldset');
    entry.className = 'art-batch-entry';
    const legend = document.createElement('legend');
    legend.textContent = `第 ${index} 关`;
    const descriptionLabel = document.createElement('label');
    descriptionLabel.htmlFor = `art-batch-description-${index}`;
    descriptionLabel.textContent = '主题描述（选填）';
    const description = document.createElement('textarea');
    description.id = descriptionLabel.htmlFor;
    description.maxLength = 2000;
    description.placeholder = '请输入本关的主题描述';
    const source = document.createElement('fieldset');
    source.className = 'art-reference-source';
    const sourceLegend = document.createElement('legend');
    sourceLegend.textContent = '参考图（选填）';
    source.append(sourceLegend);
    for (const [value, text] of [['nas', 'NAS 路径'], ['upload', '本地上传']]) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `art-batch-source-${index}`;
      radio.value = value;
      radio.checked = value === 'nas';
      radio.onchange = () => updateBatchSource(entry);
      label.append(radio, text);
      source.append(label);
    }
    const pathWrap = document.createElement('div');
    pathWrap.className = 'art-batch-path-wrap';
    const pathLabel = document.createElement('label');
    pathLabel.htmlFor = `art-batch-path-${index}`;
    pathLabel.textContent = '参考图 NAS 路径（选填）';
    const path = document.createElement('input');
    path.id = pathLabel.htmlFor;
    path.className = 'info-input art-batch-path';
    path.type = 'text';
    path.maxLength = 4000;
    path.autocomplete = 'off';
    path.placeholder = '/Volumes/ArtPuzzle/GemCrew/pixel/图片.png';
    pathWrap.append(pathLabel, path);
    const upload = makeReferenceUpload(setBatchBusy, () => { $('art-batch-message').textContent = ''; });
    batchUploads.set(entry, upload);
    entry.append(legend, descriptionLabel, description, source, pathWrap, upload.element);
    container.append(entry);
  }
  for (const [index, entry] of [...container.children].entries()) {
    entry.hidden = index >= count;
    entry.disabled = batchBusy || entry.hidden;
    updateBatchSource(entry);
  }
}

function setBatchBusy(busy) {
  batchBusy = busy;
  $('art-batch-add').disabled = busy;
  for (const control of $('art-batch-form').elements) control.disabled = busy;
  updateBatchEntries();
}

async function refreshBatchRevision() {
  const response = await fetch('/levels/api/art-requests', { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
  const revision = response.headers.get('ETag');
  if (!revision) throw new Error('无法读取需求版本，请刷新页面后重试。');
  updateRequests(await response.json(), revision);
  batchRevision = revision;
}

$('art-batch-add').onclick = async () => {
  if (batchBusy) return;
  $('art-batch-form').reset();
  for (const upload of batchUploads.values()) upload.reset();
  batchUploads.clear();
  $('art-batch-entries').replaceChildren();
  $('art-batch-message').textContent = '';
  $('art-batch-refresh').hidden = true;
  batchRevision = null;
  setBatchBusy(true);
  try {
    await refreshBatchRevision();
    $('art-request-error').hidden = true;
    $('art-batch-dialog').showModal();
  } catch (error) {
    $('art-request-error').textContent = error.message || '无法打开批量新增窗口。';
    $('art-request-error').hidden = false;
  } finally {
    setBatchBusy(false);
    if ($('art-batch-dialog').open) $('art-batch-count').focus();
  }
};
$('art-batch-count').oninput = updateBatchEntries;
$('art-batch-close').onclick = $('art-batch-cancel').onclick = () => {
  if (!batchBusy) $('art-batch-dialog').close();
};
$('art-batch-dialog').oncancel = event => { if (batchBusy) event.preventDefault(); };
$('art-batch-dialog').addEventListener('close', () => {
  for (const upload of batchUploads.values()) upload.reset();
});
$('art-batch-refresh').onclick = async () => {
  if (batchBusy) return;
  setBatchBusy(true);
  $('art-batch-message').textContent = '正在刷新需求版本…';
  try {
    await refreshBatchRevision();
    $('art-batch-refresh').hidden = true;
    $('art-batch-message').textContent = '需求版本已刷新，填写内容已保留。请确认后再次点击批量新增。';
  } catch (error) {
    $('art-batch-message').textContent = error.message || '无法刷新需求版本，请重试。';
  } finally {
    setBatchBusy(false);
  }
};
$('art-batch-form').onsubmit = async event => {
  event.preventDefault();
  if (batchBusy || !$('art-batch-form').reportValidity()) return;
  const count = $('art-batch-count').valueAsNumber;
  const activeEntries = [...$('art-batch-entries').children].slice(0, count);
  const entries = [];
  for (const [index, entry] of activeEntries.entries()) {
    const upload = batchUploads.get(entry);
    const useUpload = entry.querySelector('input[name^="art-batch-source-"]:checked').value === 'upload';
    if (useUpload && upload.hasFile && !upload.uploadId) {
      $('art-batch-message').textContent = `第 ${index + 1} 关参考图尚未上传成功，请重新上传或清除选择。`;
      return;
    }
    const reference = useUpload ? {} : { imagePath: entry.querySelector('.art-batch-path').value.trim() };
    if (useUpload && upload.uploadId) reference.uploadId = upload.uploadId;
    entries.push({
      description: entry.querySelector('textarea').value.trim(),
      ...reference,
    });
  }
  const body = { count, theme: $('art-batch-theme').value.trim(), note: $('art-batch-note').value.trim(), entries };
  setBatchBusy(true);
  $('art-batch-message').textContent = '正在批量新增美术需求…';
  try {
    const response = await fetch('/levels/api/art-requests/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': batchRevision || '' },
      body: JSON.stringify(body),
    });
    const items = await response.json();
    if (response.status === 409) $('art-batch-refresh').hidden = false;
    if (!response.ok) throw new Error(items.error || '批量新增失败，请重试。');
    updateRequests(items, response.headers.get('ETag'));
    $('art-batch-dialog').close();
    $('art-request-error').hidden = true;
  } catch (error) {
    $('art-batch-message').textContent = error.message || '批量新增失败，请重试。';
    for (const upload of batchUploads.values()) upload.allowRetry();
  } finally {
    setBatchBusy(false);
  }
};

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
    setRequestRecords(items, response.headers.get('ETag'));
    const row = cardRows.get(target.card);
    if (row) row.removed = true;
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

function setAddBusy(busy) {
  addBusy = busy;
  for (const control of $('art-request-form').elements) control.disabled = busy;
  updateSourceFields();
}

function updateSourceFields() {
  const version = ++competitorSelectionVersion;
  const source = document.querySelector('input[name="art-request-source"]:checked').value;
  const useNas = source === 'nas';
  const useCompetitor = source === 'competitor';
  const useUpload = source === 'upload';
  $('art-request-nas-wrap').hidden = !useNas;
  $('art-request-image-path').disabled = addBusy || !useNas;
  $('art-request-image-path').required = useNas;
  $('art-request-competitor-wrap').hidden = !useCompetitor;
  $('art-request-competitor-id').disabled = addBusy || !useCompetitor;
  $('art-request-competitor-id').required = useCompetitor;
  $('art-request-competitor-preview').hidden = !useCompetitor;
  $('art-request-upload-wrap').hidden = !useUpload;
  singleUpload.setDisabled(addBusy || !useUpload);
  if (useCompetitor && !addBusy) loadCompetitorOptions().then(() => {
    if (version === competitorSelectionVersion && $('art-request-competitor-id').value) updateCompetitorSelection();
  }).catch(error => {
    if (version === competitorSelectionVersion) $('art-request-status').textContent = error.message || '无法读取竞品关卡。';
  });
}

async function loadCompetitorOptions() {
  const select = $('art-request-competitor-id');
  if (select.options.length > 1) return;
  const version = competitorSelectionVersion;
  const summary = await competitorPreviews.getSummary();
  if (version !== competitorSelectionVersion) return;
  const options = summary.levels.map(level => new Option(`第 ${level.id} 关`, String(level.id)));
  select.replaceChildren(new Option('请选择竞品关卡', ''), ...options);
  select.disabled = false;
}

async function updateCompetitorSelection() {
  const version = ++competitorSelectionVersion;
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
    const summary = await competitorPreviews.getSummary();
    if (version !== competitorSelectionVersion) return;
    const level = summary.byId.get(id);
    if (!level) throw new Error('找不到该竞品关卡。');
    const data = await competitorPreviews.getPixels(summary, [id]);
    if (version !== competitorSelectionVersion || !$('art-request-dialog').open) return;
    const pixels = data.get(id);
    if (!pixels) throw new Error('无法读取竞品图片。');
    const canvas = document.createElement('canvas');
    canvas.className = 'art-request-preview-canvas';
    drawCompetitorCanvas(canvas, level, pixels, summary.palette);
    preview.replaceChildren(canvas);
  } catch (error) {
    if (version !== competitorSelectionVersion) return;
    status.textContent = error.message || '无法读取竞品图片。';
  }
}

async function openAddDialog() {
  if (addBusy) return;
  competitorSelectionVersion++;
  singleUpload.reset();
  $('art-request-form').reset();
  $('art-request-status').textContent = '';
  $('art-request-refresh').hidden = true;
  $('art-request-competitor-id').replaceChildren(new Option('请选择竞品关卡', ''));
  $('art-request-competitor-id').disabled = true;
  $('art-request-competitor-preview').replaceChildren();
  $('art-request-competitor-preview').hidden = true;
  setAddBusy(true);
  try {
    const response = await fetch('/levels/api/art-requests', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
    updateRequests(await response.json(), response.headers.get('ETag'));
    $('art-request-dialog').showModal();
  } catch (error) {
    $('art-request-error').textContent = error.message || '无法打开美术需求添加窗口。';
    $('art-request-error').hidden = false;
  } finally {
    setAddBusy(false);
  }
}

document.querySelectorAll('input[name="art-request-source"]').forEach(input => {
  input.addEventListener('change', updateSourceFields);
});
$('art-request-competitor-id').addEventListener('change', updateCompetitorSelection);
function closeAddDialog() {
  if (addBusy) return;
  competitorSelectionVersion++;
  $('art-request-dialog').close();
}
$('art-request-close').onclick = $('art-request-cancel').onclick = closeAddDialog;
$('art-request-dialog').oncancel = event => { if (addBusy) event.preventDefault(); };
$('art-request-dialog').addEventListener('close', () => {
  competitorSelectionVersion++;
  singleUpload.reset();
});
$('art-request-refresh').onclick = async () => {
  if (addBusy) return;
  setAddBusy(true);
  $('art-request-status').textContent = '正在刷新需求版本…';
  try {
    const response = await fetch('/levels/api/art-requests', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
    const revision = response.headers.get('ETag');
    if (!revision) throw new Error('无法读取需求版本，请刷新页面后重试。');
    updateRequests(await response.json(), revision);
    $('art-request-refresh').hidden = true;
    $('art-request-status').textContent = '需求版本已刷新，已选参考图和填写内容已保留。请确认后再次添加。';
  } catch (error) {
    $('art-request-status').textContent = error.message || '无法刷新需求版本，请重试。';
  } finally {
    setAddBusy(false);
  }
};
$('art-request-form').onsubmit = async event => {
  event.preventDefault();
  if (addBusy || !$('art-request-form').reportValidity()) return;
  const sourceType = document.querySelector('input[name="art-request-source"]:checked').value;
  if (sourceType === 'upload' && !singleUpload.uploadId) {
    $('art-request-status').textContent = singleUpload.hasFile ? '参考图尚未上传成功，请重新上传。' : '请先选择并上传一张参考图。';
    return;
  }
  const body = {
    sourceType,
    imagePath: $('art-request-image-path').value.trim(),
    competitorLevelId: $('art-request-competitor-id').value,
    uploadId: sourceType === 'upload' ? singleUpload.uploadId : undefined,
    description: $('art-request-description').value.trim(),
  };
  setAddBusy(true);
  $('art-request-status').textContent = '正在添加美术需求…';
  try {
    const response = await fetch('/levels/api/art-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': artRequestRevision || '' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (response.status === 409) $('art-request-refresh').hidden = false;
    if (!response.ok) throw new Error(data.error || '添加美术需求失败。');
    setRequestRecords(data, response.headers.get('ETag'));
    $('art-request-dialog').close();
    $('art-request-error').hidden = true;
    render(currentLevels, checkGuideInversions(currentLevels).inversions);
  } catch (error) {
    $('art-request-status').textContent = error.message || '添加失败，请重试。';
    singleUpload.allowRetry();
  } finally {
    setAddBusy(false);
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
    setRequestRecords(data.requests, response.headers.get('X-Art-Requests-ETag'));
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
    setRequestRecords(requests, requestsResponse.headers.get('ETag'));
    const { inversions } = checkGuideInversions(levels);
    render(levels, inversions);
  } catch (error) {
    $('art-request-count').textContent = '读取失败';
    $('art-request-error').textContent = error.message || '无法读取美术需求。';
    $('art-request-error').hidden = false;
  }
}

load();
