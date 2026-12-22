import { checkGuideInversions } from './guide-inversions.js?v=guide-types1';

const $ = id => document.getElementById(id);
let artRequests = [], artRequestRevision = null, competitorSummary, currentLevels = {};

function imageInfo(path) {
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
    canvas.setAttribute('aria-label', `竞品第 ${source.levelId} 关美术参考图`);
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
  heading.append(title);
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

function makeManualRequest(request) {
  const card = makePair(null, request.description);
  const source = request.image;
  const columns = document.createElement('div');
  columns.className = 'compare-columns';
  columns.append(makeSide('美术参考图', source.type === 'nas' ? source.path : '', null, source),
    makeSide('美术制作图', '', null));
  card.insertBefore(columns, card.querySelector('.art-request-description'));
  const note = document.createElement('p');
  note.className = 'art-request-data-warning';
  note.textContent = '此需求未记录对应 GEMCREW 关卡和制作图，暂时无法关联。';
  card.append(note);
  return card;
}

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

async function getCompetitorSummary() {
  if (!competitorSummary) {
    const response = await fetch('/levels/api/competitor-data/summary', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法读取竞品关卡。');
    if (!Array.isArray(data.levels) || !data.palette || !data.revision) throw new Error('竞品关卡摘要格式异常。');
    competitorSummary = data;
  }
  return competitorSummary;
}

function drawCompetitorCanvas(canvas, level, pixels) {
  canvas.width = level.width;
  canvas.height = level.height;
  const context = canvas.getContext('2d');
  for (const [pixel, color] of pixels) {
    context.fillStyle = competitorSummary.palette[color] || '#777';
    context.fillRect(pixel % level.width, level.height - 1 - Math.floor(pixel / level.width), 1, 1);
  }
}

async function loadCompetitorCanvases(canvases) {
  if (!canvases.length) return;
  const summary = await getCompetitorSummary();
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
    const params = new URLSearchParams({ revision: summary.revision });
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
      if (level && pixels) drawCompetitorCanvas(canvas, level, pixels);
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
function render(levels, demands) {
  previewObserver?.disconnect();
  const grid = $('art-request-grid');
  const fragment = document.createDocumentFragment();
  for (const demand of demands) {
    const entry = levels[demand.id];
    const guideEntry = levels[demand.guideId];
    const guidePath = typeof guideEntry === 'string' ? guideEntry : guideEntry?.path || '';
    const pair = makePair(demand.id, `${demand.mechanism} · 美术参考：第 ${demand.guideId} 关`);
    const columns = document.createElement('div');
    columns.className = 'compare-columns';
    columns.append(makeSide('美术参考图', guidePath, demand.guideId), makeSide('美术制作图', madeImagePath(entry), demand.id));
    pair.insertBefore(columns, pair.querySelector('.art-request-description'));
    fragment.append(pair);
  }
  for (const request of artRequests) fragment.append(makeManualRequest(request));
  fragment.append(makeAddCard());
  grid.replaceChildren(fragment);
  $('art-request-count').textContent = `${demands.length + artRequests.length} 项`;
  previewObserver = new IntersectionObserver(entries => {
    const canvases = entries.filter(entry => entry.isIntersecting).map(entry => entry.target);
    for (const canvas of canvases) previewObserver.unobserve(canvas);
    loadCompetitorCanvases(canvases).catch(error => {
      for (const canvas of canvases) {
        if (!canvas.isConnected) continue;
        const side = canvas.closest('.compare-side');
        placeholder(canvas.parentElement, '竞品图片无法读取');
        canvas.remove();
        if (side && !competitorSummary) updateDetails(side.querySelector('.compare-details'), {});
      }
      $('art-request-error').textContent = error.message || '无法读取竞品图片和关卡信息。';
      $('art-request-error').hidden = false;
    });
  }, { rootMargin: '200px' });
  for (const canvas of grid.querySelectorAll('.art-request-competitor-canvas')) previewObserver.observe(canvas);
}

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
    drawCompetitorCanvas(canvas, level, data[0][1]);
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

async function load() {
  try {
    const [levelsResponse, requestsResponse] = await Promise.all([
      fetch('/levels/api/levels', { cache: 'no-store' }),
      fetch('/levels/api/art-requests', { cache: 'no-store' }),
    ]);
    if (!levelsResponse.ok || !requestsResponse.ok) throw new Error('无法读取美术需求，请检查服务连接或重新登录。');
    const [levels, requests] = await Promise.all([levelsResponse.json(), requestsResponse.json()]);
    currentLevels = levels;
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
