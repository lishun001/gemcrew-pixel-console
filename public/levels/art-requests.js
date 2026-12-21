import { checkGuideInversions } from './guide-inversions.js?v=guide-types1';

const $ = id => document.getElementById(id);
let artRequests = [], artRequestRevision = null, competitorSummary, currentLevels = {};

function imageInfo(path) {
  const name = path.split('/').pop() || '';
  const parts = name.replace(/\.[^.]+$/, '').split('_');
  const valid = parts[0] === 'pattern' && /^\d+$/.test(parts[2] || '') &&
    /^\d+$/.test(parts[3] || '') && /^\d+$/.test(parts[4] || '') && /^\d+$/.test(parts[5] || '');
  return {
    cells: valid ? `${parts[2]} 格` : path ? '无法识别' : '未配置',
    color: valid ? `${parts[5]} 色` : path ? '无法识别' : '未配置',
    size: valid ? `${parts[3]} × ${parts[4]}` : path ? '无法识别' : '未配置',
  };
}

function makeDetails(path) {
  const info = imageInfo(path);
  const details = document.createElement('div');
  details.className = 'compare-details';
  for (const [label, value] of [['方块数量', info.cells], ['颜色数', info.color], ['图大小', info.size]]) {
    const line = document.createElement('div');
    const name = document.createElement('span');
    name.textContent = label;
    const content = document.createElement('strong');
    content.textContent = value;
    line.append(name, content);
    details.append(line);
  }
  return details;
}

function makeSide(label, path, levelId) {
  const side = document.createElement('div');
  side.className = 'compare-side';
  const title = document.createElement('div');
  title.className = 'compare-label';
  title.textContent = label;
  const imageWrap = document.createElement('div');
  imageWrap.className = 'image-wrap';
  if (path) {
    const image = document.createElement('img');
    image.alt = `${label} · 第 ${levelId} 关`;
    image.loading = 'lazy';
    image.src = '/levels/api/image?path=' + encodeURIComponent(path);
    image.onerror = () => {
      image.remove();
      const message = document.createElement('span');
      message.className = 'placeholder';
      message.textContent = '图片无法读取';
      imageWrap.append(message);
    };
    imageWrap.append(image);
  } else {
    const message = document.createElement('span');
    message.className = 'placeholder';
    message.textContent = '未配置图片';
    imageWrap.append(message);
  }
  side.append(title, imageWrap, makeDetails(path));
  return side;
}

function makeManualRequest(request) {
  const card = document.createElement('article');
  card.className = 'card art-request-manual-card';
  const heading = document.createElement('h3');
  heading.className = 'compare-heading';
  heading.textContent = '美术需求';
  const media = document.createElement('div');
  media.className = 'art-request-manual-media';
  const source = request.image;
  if (source.type === 'nas') {
    const image = document.createElement('img');
    image.alt = 'NAS 美术参考图';
    image.loading = 'lazy';
    image.src = '/levels/api/image?path=' + encodeURIComponent(source.path);
    image.onerror = () => {
      image.remove();
      const message = document.createElement('span');
      message.className = 'placeholder';
      message.textContent = '图片无法读取';
      media.append(message);
    };
    media.append(image);
  } else {
    const canvas = document.createElement('canvas');
    canvas.className = 'art-request-competitor-canvas';
    canvas.dataset.levelId = source.levelId;
    canvas.setAttribute('aria-label', `竞品第 ${source.levelId} 关美术参考图`);
    media.append(canvas);
  }
  card.append(heading, media);
  if (request.description) {
    const description = document.createElement('p');
    description.className = 'art-request-description';
    description.textContent = request.description;
    card.append(description);
  }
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

function render(levels, demands) {
  const grid = $('art-request-grid');
  const fragment = document.createDocumentFragment();
  for (const demand of demands) {
    const entry = levels[demand.id];
    const guideEntry = levels[demand.guideId];
    const levelPath = typeof entry === 'string' ? entry : entry?.path || '';
    const guidePath = typeof guideEntry === 'string' ? guideEntry : guideEntry?.path || '';
    const pair = document.createElement('article');
    pair.className = 'card compare-pair';
    const heading = document.createElement('div');
    heading.className = 'compare-heading';
    heading.textContent = `第 ${demand.id} 关 · ${demand.mechanism} · 参考第 ${demand.guideId} 关`;
    const columns = document.createElement('div');
    columns.className = 'compare-columns';
    columns.append(makeSide('美术参考', guidePath, demand.guideId), makeSide('GEMCREW', levelPath, demand.id));
    pair.append(heading, columns);
    fragment.append(pair);
  }
  for (const request of artRequests) fragment.append(makeManualRequest(request));
  fragment.append(makeAddCard());
  grid.replaceChildren(fragment);
  $('art-request-count').textContent = `${demands.length + artRequests.length} 项`;
  loadCompetitorCanvases([...grid.querySelectorAll('.art-request-competitor-canvas')]).catch(error => {
    $('art-request-error').textContent = error.message || '无法读取竞品图片。';
    $('art-request-error').hidden = false;
  });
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
