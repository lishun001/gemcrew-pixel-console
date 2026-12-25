import { guardedFetch as fetch, networkNotice } from '../network-guard.js?v=network2';
import { renderCards } from './render-cards.js';
import { checkGuideInversions, mechanisms, guideProps } from './guide-inversions.js?v=guide-boxes1';

const $ = id => document.getElementById(id);
let levels = {};
let levelSearch = '';
let levelRange = null;
const selectedMechanisms = new Set();
let editing = false, draft = [], dragged = null, editSnapshot = '';
const backToTop = $('back-to-top');
function updateBackToTop() { backToTop.hidden = editing || window.scrollY < 400; }
window.addEventListener('scroll', updateBackToTop, { passive: true });
window.addEventListener('pageshow', updateBackToTop);
backToTop.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
updateBackToTop();
function pathOf(entry) { return typeof entry === 'string' ? entry : (entry && typeof entry.path === 'string' ? entry.path : ''); }
function hasLevelInfo(entry) { return entry !== null && typeof entry === 'object' && /^\d+$/.test(String(entry.actualLevelId ?? '').trim()); }
function matchesUaFilter(entry, filter) {
  if (!filter) return true;
  if (!pathOf(entry)) return false;
  if (filter === 'pending') return hasLevelInfo(entry) && entry?.uaProduced !== true;
  return entry?.uaProduced === true && entry.uaProducer === filter;
}
function meta(path) {
  const name = path.split('/').pop() || '';
  const parts = name.replace(/\.[^.]+$/, '').split('_');
  return { name, cells: /^\d+$/.test(parts[2] || '') && parts[0] === 'pattern' ? parts[2] : '', width: /^\d+$/.test(parts[3] || '') && parts[0] === 'pattern' ? parts[3] : '', height: /^\d+$/.test(parts[4] || '') && parts[0] === 'pattern' ? parts[4] : '', mode: parts[0] === 'pattern' && ['shape','full'].includes(parts[1]) ? parts[1] : '', color: parts[0] === 'pattern' && /^\d+$/.test(parts[5] || '') ? parts[5] : '' };
}
function updateOptions() {
  const current = $('colors').value;
  const colors = [...new Set(Object.values(levels).filter(Boolean).map(p => meta(pathOf(p)).color).filter(Boolean))].sort((a,b) => Number(a)-Number(b));
  $('colors').replaceChildren(new Option('全部颜色数', ''), ...colors.map(c => new Option(`${c} 色`, c)));
  if (colors.includes(current)) $('colors').value = current;
  const names = [...new Set([...mechanisms, ...Object.values(levels).flatMap(mechanismsOf), ...selectedMechanisms])];
  const fragment = document.createDocumentFragment();
  for (const name of names) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = name;
    input.setAttribute('aria-label', name);
    input.checked = selectedMechanisms.has(name);
    const text = document.createElement('span');
    text.textContent = name;
    label.append(input, text);
    fragment.append(label);
  }
  $('mechanism-filter-options').replaceChildren(fragment);
  updateMechanismFilter();
}

function mechanismsOf(entry) {
  const value = entry?.mechanism;
  const names = Array.isArray(value) ? value : [value];
  return names.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim());
}

function updateMechanismFilter() {
  const count = selectedMechanisms.size;
  $('mechanism-filter-summary').textContent = count ? `已选 ${count} 个机制` : '全部机制';
  $('mechanism-filter-summary').title = [...selectedMechanisms].join('、');
  $('mechanism-filter-summary').setAttribute('aria-disabled', String(editing));
  $('mechanism-filter-options').disabled = editing;
  $('mechanism-filter-help').textContent = `同时包含所选机制，最多选 5 个（已选 ${count}/5）`;
  for (const input of $('mechanism-filter-options').querySelectorAll('input')) {
    input.checked = selectedMechanisms.has(input.value);
    input.disabled = editing || (count >= 5 && !input.checked);
  }
}

$('mechanism-filter-options').onchange = event => {
  const input = event.target;
  if (input.type !== 'checkbox' || editing) return;
  if (input.checked && selectedMechanisms.size < 5) selectedMechanisms.add(input.value);
  if (!input.checked) selectedMechanisms.delete(input.value);
  updateMechanismFilter();
  render();
};
$('mechanism-filter-summary').onclick = event => { if (editing) event.preventDefault(); };
document.addEventListener('click', event => {
  if (!$('mechanism-filter').contains(event.target)) $('mechanism-filter').open = false;
});
$('mechanism-filter').onkeydown = event => {
  if (event.key === 'Escape') {
    $('mechanism-filter').open = false;
    $('mechanism-filter-summary').focus();
  }
};

function updateUaBadge(title, id, entry) {
  if (!title) return;
  const existing = title.querySelector('.ua-complete-button');
  if (entry?.uaProduced !== true) { existing?.remove(); return; }
  if (existing) return;
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'ua-complete-button'; button.textContent = 'UA ✓';
  button.setAttribute('aria-label', `第 ${id} 关 UA素材已制作，点击取消`);
  button.title = 'UA素材已制作，点击取消';
  button.disabled = editing;
  button.onclick = event => { event.stopPropagation(); cancelUaProduction(id, levels[id] ?? entry); };
  title.insertBefore(button, title.querySelector('.info-button'));
}

function render({ progressive = false } = {}) {
  const color = $('colors').value, mode = $('mode').value, planning = $('planning').value, difficulty = $('difficulty').value, levelType = $('level-type').value;
  const uaFilter = $('ua-filter').value;
  const tagFilter = ['normal', 'hard', 'super hard'].includes(levelType) ? levelType : '';
  $('configured').innerHTML = `${Object.values(levels).filter(entry => pathOf(entry)).length} <em>/ 1500</em>`;
  const rows = [];
  for (let i = 1; i <= 1500; i++) {
    if (levelRange && (i < levelRange.start || i > levelRange.end)) continue;
    const entry = editing ? draft[i-1] : (levels[i] || ''), path = pathOf(entry), m = meta(path);
    if (!matchesUaFilter(entry, uaFilter)) continue;
    const hasActualId = String(entry?.actualLevelId ?? '').trim() !== '';
    if ((levelType === 'guide' && entry?.guide !== '是') ||
        (levelType === 'pending' && (!path || hasActualId || entry?.compareReview?.status === 'revision')) ||
        (levelType === 'configured' && (!path || hasActualId))) continue;
    if (tagFilter && (!path || entry?.levelTag !== tagFilter)) continue;
    if (levelSearch && i !== Number(levelSearch) && !String(entry?.actualLevelId ?? '').includes(levelSearch)) continue;
    if ((color && m.color !== color) || (mode && m.mode !== mode) || (planning && (!path || (planning === 'done') !== hasLevelInfo(entry)))) continue;
    if (difficulty && (!path || entry?.actualDifficulty !== difficulty)) continue;
    if (selectedMechanisms.size && ![...selectedMechanisms].every(name => mechanismsOf(entry).includes(name))) continue;
    rows.push({ i, entry, path, m });
  }
  renderCards($('grid'), rows, ({ i, entry, path, m }) => {
    const card = document.createElement('article'); card.className = 'card'; card.dataset.levelId = i;
    if (editing) {
      card.classList.add('editing'); card.draggable = true;
      card.ondragstart = e => { dragged = i-1; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i-1)); card.classList.add('dragging'); };
      card.ondragend = () => { dragged = null; card.classList.remove('dragging'); };
      card.ondragover = e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; };
      card.ondrop = e => { e.preventDefault(); if (dragged === null || dragged === i-1) return; const moved = draft.splice(dragged,1)[0]; draft.splice(i-1,0,moved); dragged=null; render(); };
    }
    const wrap = document.createElement('div'); wrap.className = 'image-wrap';
    if (editing && path) { const del = document.createElement('button'); del.type='button'; del.className='delete-card'; del.textContent='删除'; del.onclick = () => { if (confirm(`确定删除第 ${i} 关的图片吗？点击“完成”后生效。`)) { draft[i-1]=''; render(); } }; wrap.append(del); }
    if (path) {
      const img = document.createElement('img'); img.alt = `第 ${i} 关图片`; img.loading = 'lazy'; img.src = '/levels/api/image?path=' + encodeURIComponent(path);
      img.onerror = () => { img.remove(); const error = document.createElement('div'); error.className = 'error'; error.textContent = '图片无法读取，请检查路径'; wrap.append(error); };
      if (!editing) {
        img.setAttribute('role', 'button');
        img.tabIndex = 0;
        img.setAttribute('aria-label', `放大查看第 ${i} 关图片`);
        img.onclick = () => openImagePreview(img, m);
        img.onkeydown = event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openImagePreview(img, m);
          }
        };
      }
      wrap.prepend(img);
    } else { const placeholder = document.createElement('div'); placeholder.className = 'placeholder'; placeholder.innerHTML = '<b>＋</b>暂未配置图片'; wrap.prepend(placeholder); if (!editing) { wrap.classList.add('empty-entry'); wrap.setAttribute('role','button'); wrap.setAttribute('tabindex','0'); wrap.setAttribute('aria-label',`为第 ${i} 关录入图片`); wrap.onclick=()=>openEditor(i); wrap.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openEditor(i);}}; } }
    const body = document.createElement('div'); body.className = 'card-body';
    const title = document.createElement('div'); title.className = 'card-title'; const label = document.createElement('div'); label.textContent = `第 ${i} 关${path && !hasLevelInfo(entry) ? '（未制作）' : ''}`; if (path) label.classList.add(hasLevelInfo(entry) ? 'level-filled' : 'level-unfilled'); if (path && !editing) { label.classList.add('level-link'); label.setAttribute('role','button'); label.tabIndex=0; label.setAttribute('aria-label', `录入第 ${i} 关信息`); label.ondblclick = () => openDetails(i,levels[i] ?? entry); label.onkeydown = e => { if (e.key==='Enter' || e.key===' ') {e.preventDefault(); openDetails(i,levels[i] ?? entry);} }; } if (path) { const info = document.createElement('button'); info.type='button'; info.className='info-button'; info.textContent='ⓘ'; info.setAttribute('aria-label', `查看第 ${i} 关信息`); info.onclick = e => { e.stopPropagation(); openInfo(i, editing ? entry : (levels[i] ?? entry)); }; title.append(info); updateUaBadge(title, i, entry); } const details = document.createElement('div'); details.className='card-details'; if(path){ const cells=document.createElement('span');cells.textContent=m.cells ? `${m.cells} 格` : '格数未知';details.append(cells); const difficulty=typeof entry==='object' && entry ? entry.actualDifficulty : ''; const difficultyNames={'无卡点':'easy','微难':'mild','困难':'hard','超级难':'super','变态难':'extreme'}; if(difficulty){const badge=document.createElement('span');badge.className='difficulty-badge difficulty-'+(difficultyNames[difficulty] || 'unknown');badge.textContent=difficulty;details.append(badge);} const color=document.createElement('span');color.textContent=m.color ? `${m.color} 色` : '颜色未知';details.append(color); } title.prepend(label); body.append(title, details);
    if (path && entry?.guide === '是') {
      const guide = document.createElement('span');
      guide.className = 'guide-badge';
      guide.textContent = '引导关';
      details.prepend(guide);
    }
    if (path && entry?.compareReview?.status === 'revision') {
      const status = document.createElement('div');
      status.className = 'level-image-status';
      status.textContent = '图片待修改';
      body.append(status);
    }
    if (path) { const feedback=document.createElement('button'); feedback.type='button'; feedback.className='feedback-button'; const pending=typeof entry==='object' && entry && Array.isArray(entry.feedback) && entry.feedback.some(item=>!item.review || !['已修改','不修改'].includes(item.review.status)); feedback.textContent='关卡反馈'; if(pending) {const dot=document.createElement('span');dot.className='feedback-dot';dot.setAttribute('aria-label','有待确认反馈');feedback.append(dot);} feedback.disabled=editing; feedback.onclick=()=>openFeedback(i,levels[i] ?? entry); body.append(feedback); } else if (!editing) { if(entry && typeof entry === 'object' && entry.imageNote) { const noteText=document.createElement('div'); noteText.className='image-note-preview'; noteText.textContent=entry.imageNote; body.append(noteText); } const note=document.createElement('button');note.type='button';note.className='feedback-button image-note-button';note.textContent='图片备注';note.onclick=()=>openImageNote(i,entry);body.append(note); }
    card.append(wrap,body);
    return card;
  }, progressive);
  $('count').textContent = `策划已完成：${Object.values(levels).filter(entry => pathOf(entry) && hasLevelInfo(entry)).length} 关`; $('empty').hidden = rows.length !== 0;
}
let previewGrid = null, previewRegion = null, previewPress = null;

function readPreviewGrid(image, dimensions) {
  const columns = Number(dimensions.width), rows = Number(dimensions.height);
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 1 || rows < 1 ||
      columns * rows > 1000000 || columns > image.naturalWidth || rows > image.naturalHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  // Exported PNGs scale the logical grid to fit and center it in transparent padding.
  const cellSize = Math.min(canvas.width / columns, canvas.height / rows);
  const offsetX = (canvas.width - columns * cellSize) / 2;
  const offsetY = (canvas.height - rows * cellSize) / 2;
  const colors = new Uint32Array(columns * rows);
  let active = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = Math.floor(offsetX + (column + 0.5) * cellSize);
      const y = Math.floor(offsetY + (row + 0.5) * cellSize);
      const index = (y * canvas.width + x) * 4;
      if (!data[index + 3]) continue;
      colors[row * columns + column] = (data[index] | data[index + 1] << 8 |
        data[index + 2] << 16 | data[index + 3] << 24) >>> 0;
      active++;
    }
  }
  if (dimensions.cells && active !== Number(dimensions.cells)) return null;
  return { columns, rows, colors, cellSize, offsetX, offsetY, width: canvas.width, height: canvas.height };
}

function connectedPreviewPixels(grid, column, row) {
  const { columns, rows, colors } = grid;
  if (column < 0 || column >= columns || row < 0 || row >= rows) return null;
  const start = row * columns + column;
  const color = colors[start];
  if (!color) return null;
  const cells = [start], selected = new Uint8Array(colors.length);
  selected[start] = 1;
  for (let head = 0; head < cells.length; head++) {
    const index = cells[head], x = index % columns, y = Math.floor(index / columns);
    const neighbors = [x > 0 ? index - 1 : -1, x + 1 < columns ? index + 1 : -1,
      y > 0 ? index - columns : -1, y + 1 < rows ? index + columns : -1];
    for (const neighbor of neighbors) {
      if (neighbor >= 0 && !selected[neighbor] && colors[neighbor] === color) {
        selected[neighbor] = 1;
        cells.push(neighbor);
      }
    }
  }
  return { cells, selected, column, row };
}

function positionPreviewCount(x, y, cellHeight = 0) {
  const bubble = $('pixel-count'), image = $('image-preview');
  const width = image.clientWidth, height = image.clientHeight;
  const left = Math.max(8, Math.min(width - bubble.offsetWidth - 8, x - bubble.offsetWidth / 2));
  const below = y < bubble.offsetHeight + 16;
  const top = below ? y + cellHeight + 10 : y - bubble.offsetHeight - 10;
  bubble.classList.toggle('below', below);
  bubble.style.left = `${left}px`;
  bubble.style.top = `${Math.max(8, Math.min(height - bubble.offsetHeight - 8, top))}px`;
  bubble.style.setProperty('--arrow-x', `${Math.max(8, Math.min(bubble.offsetWidth - 8, x - left))}px`);
}

function drawPreviewRegion() {
  const image = $('image-preview'), canvas = $('pixel-selection'), bubble = $('pixel-count');
  const width = image.clientWidth, height = image.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  bubble.hidden = true;
  if (!previewGrid || !previewRegion) return;
  const { columns, rows, offsetX, offsetY, cellSize } = previewGrid;
  const { selected, cells, column, row } = previewRegion;
  const scaleX = width / previewGrid.width, scaleY = height / previewGrid.height;
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);
  context.beginPath();
  for (const index of cells) {
    const x = index % columns, y = Math.floor(index / columns);
    const left = (offsetX + x * cellSize) * scaleX, top = (offsetY + y * cellSize) * scaleY;
    const right = left + cellSize * scaleX, bottom = top + cellSize * scaleY;
    if (y === 0 || !selected[index - columns]) { context.moveTo(left, top); context.lineTo(right, top); }
    if (x === columns - 1 || !selected[index + 1]) { context.moveTo(right, top); context.lineTo(right, bottom); }
    if (y === rows - 1 || !selected[index + columns]) { context.moveTo(right, bottom); context.lineTo(left, bottom); }
    if (x === 0 || !selected[index - 1]) { context.moveTo(left, bottom); context.lineTo(left, top); }
  }
  context.strokeStyle = '#171a22';
  context.lineWidth = 5;
  context.stroke();
  context.strokeStyle = '#ff4949';
  context.lineWidth = 2.5;
  context.stroke();
  bubble.textContent = String(cells.length);
  bubble.setAttribute('aria-label', `已选中 ${cells.length} 个同色色块`);
  bubble.hidden = false;
  positionPreviewCount((offsetX + (column + 0.5) * cellSize) * scaleX,
    (offsetY + row * cellSize) * scaleY, cellSize * scaleY);
}

function selectPreviewRegion(clientX, clientY) {
  const image = $('image-preview'), rect = image.getBoundingClientRect();
  if (!previewGrid) {
    const bubble = $('pixel-count');
    bubble.textContent = '无法识别关卡格子尺寸';
    bubble.setAttribute('aria-label', bubble.textContent);
    bubble.hidden = false;
    positionPreviewCount(clientX - rect.left, clientY - rect.top);
    return;
  }
  const { offsetX, offsetY, cellSize, width, height } = previewGrid;
  const column = Math.floor(((clientX - rect.left) * width / rect.width - offsetX) / cellSize);
  const row = Math.floor(((clientY - rect.top) * height / rect.height - offsetY) / cellSize);
  previewRegion = connectedPreviewPixels(previewGrid, column, row);
  drawPreviewRegion();
}

function cancelPreviewPress() {
  clearTimeout(previewPress?.timer);
  previewPress = null;
}

function openImagePreview(thumbnail, dimensions) {
  if (!thumbnail.complete || !thumbnail.naturalWidth) return;
  const dialog = $('image-preview-dialog');
  const image = $('image-preview');
  const style = getComputedStyle(thumbnail);
  const width = thumbnail.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = thumbnail.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const scale = Math.min(width / thumbnail.naturalWidth, height / thumbnail.naturalHeight);
  dialog.style.setProperty('--preview-width', `${thumbnail.naturalWidth * scale * 3}px`);
  dialog.style.setProperty('--preview-ratio', thumbnail.naturalWidth / thumbnail.naturalHeight);
  dialog.setAttribute('aria-label', `${thumbnail.alt}放大预览，长按色块查看数量，点击图片外关闭`);
  image.alt = thumbnail.alt;
  image.src = thumbnail.src;
  previewRegion = null;
  try { previewGrid = readPreviewGrid(thumbnail, dimensions); }
  catch { previewGrid = null; }
  dialog.showModal();
  drawPreviewRegion();
}
$('image-preview').onpointerdown = event => {
  cancelPreviewPress();
  if (!event.isPrimary || event.button !== 0) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  const { clientX, clientY, pointerId } = event;
  previewPress = { clientX, clientY, pointerId, timer: setTimeout(() => {
    previewPress = null;
    selectPreviewRegion(clientX, clientY);
  }, 500) };
};
$('image-preview').onpointermove = event => {
  if (previewPress && (event.pointerId !== previewPress.pointerId ||
      Math.hypot(event.clientX - previewPress.clientX, event.clientY - previewPress.clientY) > 8)) cancelPreviewPress();
};
$('image-preview').onpointerup = $('image-preview').onpointercancel =
  $('image-preview').onlostpointercapture = cancelPreviewPress;
$('image-preview').oncontextmenu = event => event.preventDefault();
new ResizeObserver(() => {
  if ($('image-preview-dialog').open) drawPreviewRegion();
}).observe($('image-preview'));
$('image-preview-dialog').onclick = event => {
  if (event.target === $('image-preview-dialog')) $('image-preview-dialog').close();
};
$('image-preview-dialog').onclose = () => {
  cancelPreviewPress();
  previewGrid = null;
  previewRegion = null;
  drawPreviewRegion();
  $('image-preview').removeAttribute('src');
};
let infoId = null, infoEntry = null;
const uaStates = new Map();
let uaCancelRequest = null;
function openInfo(id, entry) {
  infoId=id; infoEntry=entry; const path=pathOf(entry), m=meta(path), data=typeof entry==='object' && entry ? entry : {};
  refreshUaControls(id, entry);
  $('info-image-note-wrap').hidden=!data.imageNote; $('info-image-note').textContent=data.imageNote || ''; $('info-level-tag').replaceChildren(); if(data.levelTag){const badge=document.createElement('span');badge.className='level-tag level-tag-'+data.levelTag.replace(/ /g,'-');badge.textContent=data.levelTag;$('info-level-tag').append(badge);} else $('info-level-tag').textContent='未填写'; $('info-actual-difficulty').textContent=data.actualDifficulty || '未填写';
  $('info-level-skill').textContent=data.levelSkill || '未填写'; $('info-competitor-level').textContent=data.competitorLevel || '未填写';
  setInfoSkillVisible(false);
  $('info-level-note').textContent=data.levelNote || '未填写';
  $('info-picture-description-wrap').hidden=data.picture!=='是';
  $('info-picture-description').textContent=data.pictureDescription || '未填写';
  $('info-title').textContent=`第 ${id} 关信息`; $('info-actual-level-id').textContent=data.actualLevelId || '未填写'; $('info-path').textContent=path;
  $('info-cells').textContent=m.cells || '无法识别'; $('info-size').textContent=m.width && m.height ? `${m.width} × ${m.height}` : '无法识别'; $('info-color').textContent=m.color ? `${m.color} 色` : '无法识别';
  const selectedMechanisms=Array.isArray(data.mechanism) ? data.mechanism.filter(Boolean) : (data.mechanism ? [data.mechanism] : []);
  $('info-mechanism-label').textContent=`关卡机制（${selectedMechanisms.length}种）`; $('info-mechanism').replaceChildren();
  if (!selectedMechanisms.length) $('info-mechanism').textContent='未填写';
  selectedMechanisms.forEach(name=>{const tag=document.createElement('span');tag.className='mechanism-tag';tag.textContent=name; const index=mechanisms.indexOf(name); const hue=index>=0 ? Math.round(index*360/15) : [...name].reduce((sum,c)=>sum+c.codePointAt(0),0)%360;tag.style.backgroundColor=`hsl(${hue} 34% 24%)`;tag.style.color=`hsl(${hue} 72% 82%)`; $('info-mechanism').append(tag);}); $('info-guide').textContent=data.guide || '未填写'; $('info-picture').textContent=data.picture || '未填写'; $('info-guide').classList.toggle('guide-yes',data.guide==='是'); $('info-picture').classList.toggle('picture-yes',data.picture==='是'); $('info-guide-note-wrap').hidden=data.guide!=='是'; $('info-guide-note').textContent=data.guideNote || '未填写';
  $('info-dialog').showModal();
}
function uaValue(entry) {
  return { done: entry?.uaProduced === true, producer: entry?.uaProduced === true ? (entry.uaProducer || '') : '' };
}
function uaState(id, entry) {
  if (!uaStates.has(id)) uaStates.set(id, { saved: entry, desired: uaValue(entry), running: false, message: '' });
  const state = uaStates.get(id);
  if (!state.running && JSON.stringify(state.desired) === JSON.stringify(uaValue(state.saved)) && state.saved !== entry) {
    state.saved = entry; state.desired = uaValue(entry);
  }
  return state;
}
function refreshUaControls(id, entry) {
  const state = uaState(id, entry);
  $('info-ua-produced').checked = state.desired.done;
  $('info-ua-produced').disabled = editing;
  $('info-ua-produced').title = editing ? '请退出编辑模式后修改 UA素材制作状态' : '';
  $('ua-producer-wrap').hidden = !state.desired.done;
  $('ua-producer').value = state.desired.producer;
  $('ua-producer').disabled = editing;
  $('ua-save-status').textContent = state.message || (state.desired.done && !state.desired.producer ? '请选择制作人；选择后自动保存。' : '');
}
function refreshVisibleUa(id, state) {
  if ($('info-dialog').open && infoId === id) refreshUaControls(id, state.saved);
}
$('info-close').onclick = $('info-cancel').onclick = () => $('info-dialog').close();
$('info-dialog').onclose = () => { if ($('ua-filter').value) render(); };
function finishUaCancel(accepted) {
  const request = uaCancelRequest;
  uaCancelRequest = null;
  $('ua-cancel-dialog').close();
  request?.resolve(accepted);
}
$('ua-cancel-back').onclick = $('ua-cancel-close').onclick = () => finishUaCancel(false);
$('ua-cancel-confirm').onclick = () => finishUaCancel(true);
$('ua-cancel-dialog').oncancel = event => { event.preventDefault(); finishUaCancel(false); };
async function cancelUaProduction(id, entry) {
  if (editing || uaCancelRequest) return;
  const state = uaState(id, entry);
  if (state.running) { networkNotice('正在保存，本次取消已忽略，请稍后重新操作。'); return; }
  if (!state.desired.done) return;
  $('ua-cancel-message').textContent = `确认取消第 ${id} 关的 UA素材制作勾选吗？取消后将清除该关的制作人记录。`;
  $('ua-cancel-dialog').showModal();
  const accepted = await new Promise(resolve => { uaCancelRequest = { resolve }; });
  if (accepted && !state.running) {
    state.desired = { done: false, producer: '' };
    saveUaProduction(id, state);
  }
  refreshVisibleUa(id, state);
}
$('info-ua-produced').onchange = () => {
  if (editing) return;
  const state = uaState(infoId, infoEntry);
  if (state.running) { networkNotice('正在保存，本次修改已忽略，请稍后重新操作。'); refreshVisibleUa(infoId, state); return; }
  if (!$('info-ua-produced').checked) {
    $('info-ua-produced').checked = true;
    cancelUaProduction(infoId, infoEntry);
    return;
  }
  state.desired = { done: true, producer: state.desired.producer || '' };
  state.message = '';
  refreshVisibleUa(infoId, state);
  $('ua-producer').focus();
};
$('ua-producer').onchange = () => {
  if (editing) return;
  const state = uaState(infoId, infoEntry);
  if (state.running) { networkNotice('正在保存，本次修改已忽略，请稍后重新操作。'); refreshVisibleUa(infoId, state); return; }
  state.desired = { done: true, producer: $('ua-producer').value };
  saveUaProduction(infoId, state);
};
async function saveUaProduction(id, state) {
  refreshVisibleUa(id, state);
  if (state.running) return;
  state.running = true;
  try {
    if (JSON.stringify(state.desired) !== JSON.stringify(uaValue(state.saved))) {
      const desired = { ...state.desired };
      if (desired.done && !desired.producer) return;
      state.message = '正在保存，请勿重复操作…'; refreshVisibleUa(id, state);

      const read = await fetch('/levels/api/levels', { cache: 'no-store' });
      if (!read.ok) throw Error('读取失败，请重试。');
      const current = (await read.json())[id];
      if (pathOf(current) !== pathOf(state.saved) || JSON.stringify(uaValue(current)) !== JSON.stringify(uaValue(state.saved))) {
        throw Error('该关卡的 UA 状态或图片已被其他人修改，请刷新页面后重试。');
      }
      const saved = await fetch('/levels/api/ua-production', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': read.headers.get('ETag') },
        body: JSON.stringify({ id, done: desired.done, producer: desired.producer }),
      });
      if (!saved.ok) {
        const problem = await saved.json().catch(() => ({}));
        throw Error(problem.error || '保存失败，请重试。');
      }
      state.saved = await saved.json(); levels[id] = state.saved;
      if (infoId === id) infoEntry = state.saved;
      const card = $('grid').querySelector(`[data-level-id="${id}"]`);
      updateUaBadge(card?.querySelector('.card-title'), id, state.saved);
      if (!matchesUaFilter(state.saved, $('ua-filter').value)) {
        card?.remove(); $('empty').hidden = $('grid').childElementCount !== 0;
      }
      state.message = desired.done ? `已保存 · 制作人 ${desired.producer}` : '已取消 UA素材制作勾选';
      refreshVisibleUa(id, state);
    }
  } catch (error) {
    state.desired = uaValue(state.saved);
    state.message = error.message;
    alert(error.message);
  } finally {
    state.running = false;
    if (state.desired.done && !state.desired.producer) state.message = '';
    else if (JSON.stringify(state.desired) === JSON.stringify(uaValue(state.saved)) && state.message.startsWith('正在保存')) state.message = '状态已保存';
    refreshVisibleUa(id, state);
  }
}
function setInfoSkillVisible(visible) {
  $('info-level-skill').hidden = !visible;
  $('info-skill-hidden').hidden = visible;
  const button = $('info-skill-toggle');
  const label = visible ? '隐藏对应技巧' : '显示对应技巧';
  button.setAttribute('aria-expanded', String(visible));
  button.setAttribute('aria-label', label);
  button.title = label;
}
$('info-skill-toggle').onclick = () => setInfoSkillVisible($('info-level-skill').hidden);
let detailsId, detailsEntry;
let actualIdCheck = 0, actualIdTimer, actualIdResolve = null, detailsSaving = false;
function openDetails(id, entry) {
  actualIdCheck++; clearTimeout(actualIdTimer);
  $('actual-level-id').setCustomValidity('');
  $('actual-id-status').textContent = '';
  detailsId=id; detailsEntry=entry; const data=typeof entry==='object' && entry ? entry : {};
  $('level-tag').value=data.levelTag || ''; $('actual-difficulty').value=data.actualDifficulty || ''; $('level-skill').value=data.levelSkill || ''; $('competitor-level').value=data.competitorLevel || '';
  $('details-title').textContent=`第 ${id} 关信息录入`; $('actual-level-id').value=data.actualLevelId || '';
  const selected=Array.isArray(data.mechanism) ? data.mechanism : (data.mechanism ? [data.mechanism] : []);
  $('mechanism-options').replaceChildren();
  // Preserve previously entered mechanisms that are not in the current list.
  [...mechanisms,...selected.filter(x=>!mechanisms.includes(x))].forEach(name=>{const label=document.createElement('label'), input=document.createElement('input'), span=document.createElement('span'); input.type='checkbox';input.value=name;input.checked=selected.includes(name);span.textContent=name;label.append(input,span);$('mechanism-options').append(label);});
  for (const key of ['guide','picture']) { const value=data[key] === '是' || data[key] === '否' ? data[key] : ''; for(const input of document.querySelectorAll(`input[name="${key}"]`)) input.checked=input.value===value; }
  const legacyGuide = typeof data.guideNote === 'string' ? data.guideNote.trim() : '';
  const guideMechanisms = [...new Set([...mechanisms,...selected.filter(name=>typeof name==='string' && name.trim()).map(name=>name.trim())])];
  $('guide-note').replaceChildren(new Option('请选择引导类型', ''));
  for (const [label, values] of [['机制',guideMechanisms], ['道具',guideProps]]) {
    const group=document.createElement('optgroup'); group.label=label;
    for (const value of values) group.append(new Option(value,value));
    $('guide-note').append(group);
  }
  $('guide-note').value=[...guideMechanisms,...guideProps].includes(legacyGuide) ? legacyGuide : '';
  $('guide-legacy-note').hidden=!legacyGuide || !!$('guide-note').value;
  $('guide-legacy-note').textContent=legacyGuide && !$('guide-note').value ? `原引导备注：${data.guideNote}。请确认并选择对应引导类型。` : '';
  updateGuideNote();
  $('picture-description').value=data.pictureDescription || ''; updatePictureDescription();
  $('level-note').value=data.levelNote || '';
  $('details-dialog').showModal();
  const oldConflict = actualIdConflict(levels, id, $('actual-level-id').value);
  if ($('actual-level-id').value && oldConflict.conflicts.length) {
    $('actual-id-status').textContent = `原有 ID 与第 ${oldConflict.conflicts.join('、')} 关重复；不修改 ID 时仍可保存其他信息。`;
  }
}
function updateGuideNote() {
  const isGuide=document.querySelector('input[name="guide"]:checked').value === '是';
  $('guide-note-wrap').hidden=!isGuide;
  $('guide-note').required=isGuide; $('guide-note').disabled=!isGuide;
}
function updatePictureDescription() {
  $('picture-description-wrap').hidden=document.querySelector('input[name="picture"]:checked').value !== '是';
}
document.querySelectorAll('input[name="picture"]').forEach(input=>input.addEventListener('change',updatePictureDescription));
document.querySelectorAll('input[name=\"guide\"]').forEach(input=>input.addEventListener('change',updateGuideNote));
function normalizedActualId(value) {
  return String(value ?? '').trim().replace(/^0+(?=\d)/, '');
}
function actualIdConflict(data, id, value) {
  const normalized = normalizedActualId(value);
  const used = new Set(), conflicts = [];
  for (const [key, entry] of Object.entries(data)) {
    if (String(key) === String(id)) continue;
    const actualId = String(entry?.actualLevelId ?? '').trim();
    if (!/^\d+$/.test(actualId)) continue;
    const number = normalizedActualId(actualId);
    used.add(number);
    if (number === normalized) conflicts.push(key);
  }
  let available = 1;
  while (used.has(String(available))) available++;
  conflicts.sort((a, b) => Number(a) - Number(b));
  return { conflicts, available: String(available) };
}

function finishActualIdPrompt(accepted) {
  const resolve = actualIdResolve;
  actualIdResolve = null;
  $('actual-id-dialog').close();
  resolve?.(accepted);
}
$('actual-id-use').onclick = () => finishActualIdPrompt(true);
$('actual-id-cancel').onclick = $('actual-id-close').onclick = () => finishActualIdPrompt(false);
$('actual-id-dialog').oncancel = event => { event.preventDefault(); finishActualIdPrompt(false); };
async function confirmActualId(data, id, value) {
  if (!value || normalizedActualId(value) === normalizedActualId(data[id]?.actualLevelId)) return true;
  const { conflicts, available } = actualIdConflict(data, id, value);
  if (!conflicts.length) return true;
  $('actual-id-message').textContent = `实际关卡数字 ID ${value} 已被第 ${conflicts.join('、')} 关占用。推荐最小未占用 ID：${available}。`;
  $('actual-id-use').textContent = `使用推荐 ID ${available}`;
  $('actual-id-status').textContent = `ID ${value} 已被占用，推荐使用 ${available}。`;
  $('actual-id-dialog').showModal();
  const accepted = await new Promise(resolve => { actualIdResolve = resolve; });
  if (accepted) {
    $('actual-level-id').value = available;
    $('actual-level-id').setCustomValidity('');
    $('actual-id-status').textContent = `已填入推荐 ID ${available}，保存时将再次检查。`;
  } else {
    $('actual-level-id').setCustomValidity('该 ID 已被占用，请修改实际关卡 ID。');
    $('actual-level-id').focus();
  }
  return accepted;
}
async function checkActualIdInput(check, id, value) {
  if (detailsSaving || !/^\d+$/.test(value)) return;
  try {
    const response = await fetch('/levels/api/levels', { cache: 'no-store' });
    if (!response.ok) throw Error();
    const current = await response.json();
    if (check !== actualIdCheck || id !== detailsId || !$('details-dialog').open || $('actual-level-id').value.trim() !== value) return;
    const valid = await confirmActualId(current, id, value);
    if (valid && check === actualIdCheck && !$('actual-id-status').textContent) {
      const existing = actualIdConflict(current, id, value).conflicts;
      $('actual-id-status').textContent = existing.length
        ? `原有 ID 与第 ${existing.join('、')} 关重复；不修改 ID 时仍可保存其他信息。`
        : '该 ID 可用。';
    }
  } catch {
    if (check === actualIdCheck) $('actual-id-status').textContent = '暂时无法检查，保存时会重新校验。';
  }
}
$('actual-level-id').oninput = () => {
  const check = ++actualIdCheck, id = detailsId, value = $('actual-level-id').value.trim();
  clearTimeout(actualIdTimer);
  $('actual-level-id').setCustomValidity('');
  $('actual-id-status').textContent = value ? '正在检查 ID…' : '';
  if (value && !/^\d+$/.test(value)) { $('actual-id-status').textContent = '实际关卡数字 ID 只能填写数字。'; return; }
  if (!value) return;
  actualIdTimer = setTimeout(() => {
    $('actual-id-status').textContent = '';
    checkActualIdInput(check, id, value);
  }, 400);
};
$('details-close').onclick=$('details-cancel').onclick=()=>{
  if (detailsSaving) return;
  actualIdCheck++;
  $('details-dialog').close();
};
$('details-dialog').oncancel = event => {
  if (detailsSaving) event.preventDefault();
  else actualIdCheck++;
};
$('details-form').onsubmit=async e=>{
  e.preventDefault();
  if (detailsSaving) return;
  let actualId=$('actual-level-id').value.trim(); if(actualId && !/^\d+$/.test(actualId)){alert('实际关卡数字 ID 只能填写数字。');return;}
  const isGuide=document.querySelector('input[name="guide"]:checked').value === '是';
  if (isGuide && !$('guide-note').reportValidity()) return;
  actualIdCheck++; clearTimeout(actualIdTimer);
  detailsSaving = true;
  const controls = [...$('details-form').elements].map(control => ({ control, disabled: control.disabled }));
  for (const { control } of controls) control.disabled = true;
  try {
    const response=await fetch('/levels/api/levels',{cache:'no-store'}); if(!response.ok) throw Error(); const current=await response.json();
    if(JSON.stringify(current[detailsId])!==JSON.stringify(detailsEntry)) {alert('该关卡已发生变化，请关闭窗口后重新打开。');return;}
    if (!await confirmActualId(current, detailsId, actualId)) return;
    actualId = $('actual-level-id').value.trim();
    const previous=typeof detailsEntry==='object' && detailsEntry ? detailsEntry : {};
    current[detailsId]={...previous,path:pathOf(detailsEntry),actualLevelId:actualId,levelSkill:$('level-skill').value.trim(),competitorLevel:$('competitor-level').value.trim(),levelTag:$('level-tag').value,actualDifficulty:$('actual-difficulty').value,mechanism:[...$('mechanism-options').querySelectorAll('input:checked')].map(x=>x.value),guide:document.querySelector('input[name="guide"]:checked').value,picture:document.querySelector('input[name="picture"]:checked').value,guideNote:isGuide ? $('guide-note').value : (previous.guideNote || '')};
    current[detailsId].levelNote=$('level-note').value.trim();
    current[detailsId].pictureDescription=$('picture-description').value.trim();
    const saved=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','X-Level-Action':'edit-info','If-Match':response.headers.get('ETag')},body:JSON.stringify(current)});if(saved.status===409){alert('其他人刚刚修改了数据，请刷新页面后重试。');return;} if(!saved.ok) { const problem = await saved.json().catch(() => ({})); alert(problem.error || '保存失败，请重试。'); return; }
    levels=current;updateOptions();render();$('details-dialog').close();$('toast').textContent='关卡信息已保存';$('toast').style.display='block';setTimeout(()=>$('toast').style.display='none',2500);
  } catch (error) {alert(error.message || '保存失败，请手动重试。');}
  finally {
    detailsSaving = false;
    for (const { control, disabled } of controls) control.disabled = disabled;
  }
};
let feedbackId, feedbackEntry;
function openFeedback(id,entry) {
  feedbackId=id; feedbackEntry=entry; $('feedback-level').textContent=`第 ${id} 关`;
  const list=typeof entry==='object' && Array.isArray(entry.feedback) ? entry.feedback : [];
  updatePendingFeedback(); $('feedback-comment').value=''; updateFeedbackCount(); $('feedback-dialog').showModal();
}
function updatePendingFeedback() { const list=typeof feedbackEntry==='object' && Array.isArray(feedbackEntry.feedback) ? feedbackEntry.feedback : []; const count=list.filter(item=>!item.review || !['已修改','不修改'].includes(item.review.status)).length; $('feedback-pending').textContent=count; $('feedback-pending').hidden=count===0; $('feedback-history').setAttribute('aria-label',count ? `历史记录，${count} 条待策划确认` : '历史记录'); }
function updateFeedbackCount() { $('feedback-count').textContent=`${Array.from($('feedback-comment').value).length} / 50 字`; }
$('feedback-comment').oninput=updateFeedbackCount;
$('feedback-close').onclick=$('feedback-cancel').onclick=()=>$('feedback-dialog').close();
$('feedback-history').onclick=()=>{
  const list=typeof feedbackEntry==='object' && Array.isArray(feedbackEntry.feedback) ? feedbackEntry.feedback : [];
  $('feedback-dialog').close(); $('feedback-history-level').textContent=`第 ${feedbackId} 关`; $('feedback-history-list').replaceChildren();
  if(!list.length) $('feedback-history-list').textContent='暂无反馈记录';
  [...list].reverse().forEach((item,index)=>{const row=document.createElement('div'); row.className='feedback-history-item'; if (!item.review || !['已修改','不修改'].includes(item.review.status)) row.classList.add('feedback-unconfirmed'); else if(item.review.status === '已修改') row.classList.add('feedback-confirmed'); else row.classList.add('feedback-deferred'); const content=document.createElement('div');content.className='feedback-history-content';const head=document.createElement('strong');head.textContent=`第 ${list.length-index} 次反馈 · ${item.time || ''}`; const text=document.createElement('p');text.textContent=item.comment || '未填写评论';content.append(head,text);if(item.review){const review=document.createElement('p');review.className='review-result';review.textContent=`策划回复：${item.review.note || '无备注'}`;content.append(review);}const button=document.createElement('button');button.type='button';button.className='secondary planner-button';button.textContent=item.review?.status === '已修改' ? '已修改' : item.review?.status === '不修改' ? '暂不修改' : '策划确认'; if(item.review?.status === '已修改') button.classList.add('planner-done'); else if(item.review?.status === '不修改') button.classList.add('planner-not-done'); button.onclick=()=>openPlanner(list.length-1-index,item);row.append(content,button);$('feedback-history-list').append(row);});
  $('feedback-history-count').textContent=`共 ${list.length} 条记录`; $('feedback-history-dialog').showModal();
};
$('feedback-history-close').onclick=()=>$('feedback-history-dialog').close();
$('feedback-history-back').onclick=()=>{$('feedback-history-dialog').close();$('feedback-dialog').showModal();};
let plannerIndex;
function openPlanner(index,item) {
  plannerIndex=index; $('planner-feedback').textContent=`第 ${feedbackId} 关 · 第 ${index+1} 次反馈：${item.comment || '未填写评论'}`;
  $('planner-note').value=item.review?.note || '';
  document.querySelectorAll('input[name="planner-status"]').forEach(input=>{input.checked=input.value===(item.review?.status || '');});
  $('feedback-history-dialog').close(); $('planner-dialog').showModal();
}
function closePlanner() {$('planner-dialog').close();$('feedback-history').click();}
$('planner-close').onclick=$('planner-cancel').onclick=closePlanner;
$('planner-form').onsubmit=async e=>{
  e.preventDefault(); const status=document.querySelector('input[name="planner-status"]:checked'); if(!status) return;
  try {const response=await fetch('/levels/api/levels',{cache:'no-store'});if(!response.ok)throw Error();const current=await response.json();
    if(JSON.stringify(current[feedbackId])!==JSON.stringify(feedbackEntry)){alert('该关卡已发生变化，请关闭后重新打开。');return;}
    const entry={...current[feedbackId]}, history=[...entry.feedback]; history[plannerIndex]={...history[plannerIndex],review:{note:$('planner-note').value.trim(),status:status.value,time:new Date().toISOString()}};entry.feedback=history;current[feedbackId]=entry;
    const saved=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','X-Level-Action':'planner-review','If-Match':response.headers.get('ETag')},body:JSON.stringify(current)});if(saved.status===409){alert('其他人刚刚修改了数据，请刷新页面后重试。');return;}if(!saved.ok)throw Error();
    levels=current;feedbackEntry=entry;updatePendingFeedback();render();closePlanner();
  }catch(error){alert(error.message || '保存失败，请手动重试。');}
};
$('feedback-form').onsubmit=async e=>{
  e.preventDefault(); const comment=$('feedback-comment').value.trim(); if(Array.from(comment).length>50){alert('评论最多 50 字。');return;}
  try {const response=await fetch('/levels/api/levels',{cache:'no-store'});if(!response.ok)throw Error();const current=await response.json();
    if(JSON.stringify(current[feedbackId])!==JSON.stringify(feedbackEntry)){alert('该关卡已发生变化，请关闭后重新打开。');return;}
    const previous=typeof feedbackEntry==='object' && feedbackEntry ? feedbackEntry : {};
    const history=Array.isArray(previous.feedback) ? previous.feedback : [];
    current[feedbackId]={...previous,path:pathOf(feedbackEntry),feedback:[...history,{comment,time:new Date().toISOString()}]};
    const saved=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','X-Level-Action':'level-feedback','If-Match':response.headers.get('ETag')},body:JSON.stringify(current)});if(saved.status===409){alert('其他人刚刚修改了数据，请刷新页面后重试。');return;}if(!saved.ok)throw Error();
    levels=current;updateOptions();render();$('feedback-dialog').close();$('toast').textContent='关卡反馈已提交';$('toast').style.display='block';setTimeout(()=>$('toast').style.display='none',2500);
  }catch(error){alert(error.message || '提交失败，请手动重试。');}
};
let imageNoteId, imageNoteEntry;
function openImageNote(id, entry) {
  imageNoteId=id; imageNoteEntry=entry; $('image-note-title').textContent=`第 ${id} 关图片备注`; $('image-note-text').value=(entry && typeof entry==='object' ? entry.imageNote : '') || ''; $('image-note-dialog').showModal();
}
$('image-note-close').onclick=$('image-note-cancel').onclick=()=>$('image-note-dialog').close();
$('image-note-form').onsubmit=async e=>{
  e.preventDefault();
  try {
    const response=await fetch('/levels/api/levels',{cache:'no-store'}); if(!response.ok) throw Error(); const current=await response.json();
    if(JSON.stringify(current[imageNoteId] || '')!==JSON.stringify(imageNoteEntry || '')) {alert('该关卡已发生变化，请刷新页面后重试。');return;}
    const previous=current[imageNoteId] && typeof current[imageNoteId]==='object' ? current[imageNoteId] : {}; const note=$('image-note-text').value.trim();
    if(note) current[imageNoteId]={...previous,path:'',imageNote:note}; else { const updated={...previous};delete updated.imageNote;if(Object.keys(updated).some(k=>k!=='path')) current[imageNoteId]=updated; else delete current[imageNoteId]; }
    const saved=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','X-Level-Action':'image-note','If-Match':response.headers.get('ETag')},body:JSON.stringify(current)});
    if(saved.status===409){alert('其他人刚刚修改了数据，请刷新页面后重试。');return;} if(!saved.ok)throw Error();
    levels=current;updateOptions();render();$('image-note-dialog').close();$('toast').textContent='图片备注已保存';$('toast').style.display='block';setTimeout(()=>$('toast').style.display='none',2500);
  } catch (error) {alert(error.message || '保存失败，请手动重试。');}
};
function firstFree() { for (let i=1; i<=1500; i++) if (!pathOf(levels[i])) return i; return ''; }
function openEditor(id = null) { $('level-id').value = id === null ? firstFree() : id; $('image-path').value = ''; $('csv-file').value = ''; document.querySelector('.import-section').hidden = id !== null; $('editor').showModal(); }
$('open').onclick = () => openEditor();
$('close').onclick = $('cancel').onclick = () => $('editor').close();
async function saveEntries(entries, allowOverwrite = false) {
  try {
    const read = await fetch('/levels/api/levels', {cache:'no-store'}); if (!read.ok) throw Error('读取失败');
    const current = await read.json();
    // Compare normalized absolute paths; do not treat replacing the same slot as a duplicate.
    const normalizePath = path => { const parts=[]; for (const part of path.split('/')) { if (!part || part === '.') continue; if (part === '..') parts.pop(); else parts.push(part.normalize('NFC')); } return '/' + parts.join('/'); };
    const known = new Map();
    Object.entries(current).forEach(([id,entry])=>{const path=pathOf(entry);if(path){const key=normalizePath(path);if(!known.has(key))known.set(key,[]);known.get(key).push(id);}});
    const incoming = new Map(), duplicates=[];
    for (const [id,path] of entries) {
      const key=normalizePath(path), existing=(known.get(key)||[]).filter(other=>String(other)!==String(id)), earlier=incoming.get(key);
      if(existing.length || earlier !== undefined) duplicates.push({id,existing,earlier});
      if(!incoming.has(key)) incoming.set(key,id);
    }
    if(duplicates.length) {
      const messages=duplicates.map(d=>`第 ${d.id} 关的图片已用于 ${[...d.existing.map(x=>`第 ${x} 关`),...(d.earlier !== undefined ? [`本次导入的第 ${d.earlier} 关`] : [])].join('、')}`);
      if(!allowOverwrite) { alert(`图片重复，整批无法导入：\n${messages.join('\n')}`); return false; }
      if(!confirm(`${messages.join('\n')}。\n仍要继续录入吗？`)) return false;
    }
    const conflicts = entries.filter(([id]) => pathOf(current[id])).map(([id]) => id);
    if (conflicts.length) { levels = current; updateOptions(); render(); if (!allowOverwrite) { alert(`关卡无法导入，因为 ID 冲突：${conflicts.join('、')}。请修改后重试。`); return false; } if (!confirm(`关卡 ID ${conflicts[0]} 已存在。确认覆盖原关卡吗？`)) return false; }
    const next = {...current}; entries.forEach(([id,path]) => { const prior=current[id]; next[id] = prior && typeof prior==='object' && !pathOf(prior) ? {...prior,path} : path; });
    const res = await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','X-Level-Action':allowOverwrite ? 'single-entry' : 'csv-import','If-Match':read.headers.get('ETag')},body:JSON.stringify(next)});
    if (res.status===409) { alert('其他人刚刚修改了数据，请刷新页面后重试。'); return false; } if (!res.ok) throw Error('保存失败');
    levels=next; updateOptions(); render(); $('editor').close(); $('toast').textContent=`已保存 ${entries.length} 个关卡`; $('toast').style.display='block'; setTimeout(()=>$('toast').style.display='none',2500); return true;
  } catch (error) { alert(error.message || '保存失败，请手动重试。'); return false; }
}
$('form').onsubmit = async e => {
  e.preventDefault(); const id = Number($('level-id').value), path = $('image-path').value.trim();
  if (!Number.isInteger(id) || id < 1 || id > 1500) { alert('关卡 ID 必须是 1～1500 的整数。'); return; }
  if (!path.startsWith('/')) { alert('请填写以 / 开头的图片绝对路径。'); return; }
  await saveEntries([[id,path]], true);
};
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, ''); const rows=[]; let row=[], cell='', quoted=false, afterQuote=false;
  for (let i=0;i<text.length;i++) { const c=text[i];
    if (quoted) { if(c==='"') { if(text[i+1]==='"') {cell+='"';i++;} else {quoted=false;afterQuote=true;} } else cell+=c; }
    else if(c==='"') { if(cell || afterQuote) throw Error('引号格式不正确'); quoted=true; }
    else if(c===',') {row.push(cell);cell='';afterQuote=false;}
    else if(c==='\n' || c==='\r') {if(c==='\r' && text[i+1]==='\n') i++; row.push(cell); rows.push(row);row=[];cell='';afterQuote=false;}
    else {if(afterQuote && !/\s/.test(c)) throw Error('引号格式不正确'); if(!afterQuote) cell+=c;}
  }
  if(quoted) throw Error('引号未闭合'); if(cell || row.length || afterQuote) {row.push(cell);rows.push(row);}
  return rows.filter(r => r.some(v => v.trim() !== ''));
}
$('csv-file').onchange = async e => {
  const file=e.target.files[0]; if(!file) return;
  try {
    const rows=parseCSV(await file.text()); if(!rows.length) throw Error('文件为空');
    const headers=rows[0].map(v=>v.trim().toLowerCase()); const idCol=headers.indexOf('id'), pathCol=headers.indexOf('path');
    if(idCol<0 || pathCol<0 || headers.length!==2 || idCol===pathCol) throw Error('表头必须为 id,path 两列');
    const entries=[], seen=new Set();
    rows.slice(1).forEach((row,index)=>{ const rowNum=index+2; if(row.length!==2) throw Error(`第 ${rowNum} 行必须有两列`); const raw=row[idCol].trim(), path=row[pathCol].trim(); const id=Number(raw); if(!/^\d+$/.test(raw)||!Number.isInteger(id)||id<1||id>1500) throw Error(`第 ${rowNum} 行 ID 必须是 1～1500 的整数`); if(seen.has(id)) throw Error(`文件中 ID ${id} 重复，关卡无法创建`); if(!path.startsWith('/')) throw Error(`第 ${rowNum} 行请填写以 / 开头的图片绝对路径`); seen.add(id); entries.push([id,path]); });
    if(!entries.length) throw Error('没有可导入的关卡'); await saveEntries(entries);
  } catch(err) { alert(`导入失败：${err.message}`); } finally {e.target.value='';}
};
function setEditing(value) {
  editing=value; $('edit').hidden=true; $('edit-cancel').hidden=!value; $('edit-done').hidden=!value;
  updateBackToTop();
  $('level-search').hidden=value; $('swap-levels').hidden=!value;
  $('level-range-toggle').hidden=value;
  if (value) setLevelRangeOpen(false);
  if (!value) $('swap-dialog').close();
  $('level-search-input').disabled=value; $('level-search').querySelector('button').disabled=value;
  $('colors').disabled=value; $('mode').disabled=value; $('planning').disabled=value; $('difficulty').disabled=value; $('level-type').disabled=value; $('ua-filter').disabled=value; $('reset').disabled=value; $('open').disabled=value;
  if(value) { $('colors').value=''; $('mode').value=''; $('planning').value=''; $('difficulty').value=''; $('level-type').value=''; $('ua-filter').value=''; levelSearch=''; $('level-search-input').value=''; $('level-search-input').setCustomValidity(''); }
  if (value) { selectedMechanisms.clear(); $('mechanism-filter').open = false; }
  updateMechanismFilter();
  render();
}
$('edit').onclick = async () => {
  try { const res=await fetch('/levels/api/levels',{cache:'no-store'}); if(!res.ok) throw Error(); levels=await res.json(); editSnapshot=JSON.stringify(levels); draft=Array.from({length:1500},(_,i)=>levels[i+1] || ''); setEditing(true); }
  catch (error) { alert(error.message || '无法读取关卡，请手动重试。'); }
};
$('swap-levels').onclick = () => {
  if (!editing) return;
  $('swap-form').reset(); $('swap-error').textContent='';
  $('swap-dialog').showModal();
};
$('swap-close').onclick = $('swap-cancel').onclick = () => $('swap-dialog').close();
$('swap-form').onsubmit = event => {
  event.preventDefault();
  if (!editing) return;
  const first = Number($('swap-first').value), second = Number($('swap-second').value);
  const error = $('swap-error'); error.textContent='';
  if (![first, second].every(id => Number.isInteger(id) && id >= 1 && id <= 1500)) {
    error.textContent='请输入 1～1500 的关卡序号。'; return;
  }
  if (first === second) { error.textContent='请选择两个不同的关卡。'; return; }
  const guideIds = [first, second].filter(id => draft[id-1]?.guide === '是');
  if (guideIds.length) { error.textContent=`${guideIds[0]}关是引导关不能交换`; return; }
  [draft[first-1], draft[second-1]] = [draft[second-1], draft[first-1]];
  dragged=null;
  render(); $('swap-dialog').close();
  $('toast').textContent=`第 ${first} 关与第 ${second} 关已交换，点击“完成”保存。`;
  $('toast').style.display='block'; setTimeout(()=>$('toast').style.display='none',2500);
};
$('edit-cancel').onclick = () => { if(confirm('放弃本次拖动、删除和关卡交换的修改吗？')) setEditing(false); };
$('edit-done').onclick = async () => {
  const next={}; draft.forEach((path,i)=>{if(path) next[i+1]=path;});
  try { const check=await fetch('/levels/api/levels',{cache:'no-store'}); if(!check.ok) throw Error(); if(JSON.stringify(await check.json()) !== editSnapshot) { alert('关卡数据已在其他页面发生变化，请取消编辑并重新打开，以免覆盖其他修改。'); return; } const res=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','X-Level-Action':'reorder-delete','If-Match':check.headers.get('ETag')},body:JSON.stringify(next)}); if(res.status===409){alert('其他人刚刚修改了数据，请取消编辑并重新打开。');return;} if(!res.ok) throw Error(); levels=next; updateOptions(); setEditing(false); $('toast').textContent='关卡顺序已保存'; $('toast').style.display='block'; setTimeout(()=>$('toast').style.display='none',2500); }
  catch (error) { alert(error.message || '保存失败，请手动重试。'); }
};
$('colors').onchange = $('mode').onchange = $('planning').onchange = $('difficulty').onchange = $('level-type').onchange = $('ua-filter').onchange = render;
$('level-search').onsubmit = event => {
  event.preventDefault();
  if (editing) return;
  const input = $('level-search-input'), value = input.value.trim();
  const match = /^(?:第\s*)?([0-9]+)\s*关?$/.exec(value);
  input.setCustomValidity(value && !match ? '请输入关卡数字 ID，例如 53 或 53关。' : '');
  if (!input.reportValidity()) return;
  levelSearch = match ? match[1].replace(/^0+(?=\d)/, '') : '';
  render();
};
$('level-search-input').oninput = () => {
  $('level-search-input').setCustomValidity('');
  if (!$('level-search-input').value.trim() && levelSearch) { levelSearch=''; render(); }
};
$('reset').onclick = () => { $('colors').value=''; $('mode').value=''; $('planning').value=''; $('difficulty').value=''; $('level-type').value=''; $('ua-filter').value=''; selectedMechanisms.clear(); updateMechanismFilter(); $('mechanism-filter').open=false; levelSearch=''; $('level-search-input').value=''; $('level-search-input').setCustomValidity(''); clearLevelRange(); render(); };
fetch('/levels/api/levels').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{levels=data;updateOptions();render({ progressive: true })}).catch(()=>{render({ progressive: true }); alert('无法读取关卡数据，请刷新页面或重新登录。')});

let historyRecords=[];
const historyNames={'ua-production':'修改 UA素材制作状态','single-entry':'单条录入或覆盖','csv-import':'CSV 批量导入','edit-info':'修改关卡信息','level-feedback':'提交关卡反馈','compare-review':'1v1关卡确认','planner-review':'策划确认','image-note':'修改图片备注','reorder-delete':'排序或删除','save':'保存关卡'};
$('history-open').onclick=async()=>{
  $('history-list').textContent='正在加载…'; $('history-dialog').showModal();
  try {const response=await fetch('/levels/api/history',{cache:'no-store'});if(!response.ok) throw Error();historyRecords=await response.json();$('history-count').textContent=`${historyRecords.length} 条记录`; $('history-list').replaceChildren();
    if(!historyRecords.length){$('history-list').textContent='暂无记录';return;}
    historyRecords.forEach(record=>{const item=document.createElement('details');item.className='history-item';const summary=document.createElement('summary');summary.textContent=`${record.time} · IP ${record.ip} · ${historyNames[record.action]||record.action} · ${record.changes.length} 个位置`;const pre=document.createElement('pre');pre.textContent=JSON.stringify(record,null,2);item.append(summary,pre);$('history-list').append(item);});
  }catch{$('history-list').textContent='无法加载历史记录，请确认服务已更新并重新启动。';}
};
$('history-close').onclick=()=>$('history-dialog').close();
$('history-copy').onclick=async()=>{try{await navigator.clipboard.writeText(JSON.stringify(historyRecords,null,2));$('toast').textContent='历史记录已复制';$('toast').style.display='block';setTimeout(()=>$('toast').style.display='none',2500);}catch{alert('复制失败，请展开记录后手动复制。');}};

let inversionCheckRequest = 0, inversionController = null, inversionClickAnywhere = false;
function renderInversionRows(target, rows, confirmed) {
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.className = confirmed ? 'inversion-row' : 'inversion-pending-row';
    const values = [
      `第 ${row.id} 关`, row.actualId === '' ? '未填写' : String(row.actualId),
      confirmed ? `${row.mechanism}引导倒挂` : `${row.mechanism}：${row.reason}`,
      row.guideId == null ? '未明确' : `第 ${row.guideId} 关`,
    ];
    for (const value of values) {
      const td = document.createElement('td'); td.textContent=value; tr.append(td);
    }
    fragment.append(tr);
  }
  target.replaceChildren(fragment);
}
$('inversion-open').onclick = async () => {
  const request = ++inversionCheckRequest, inDraft = editing;
  inversionController?.abort();
  const controller = new AbortController(); inversionController=controller;
  inversionClickAnywhere=false;
  $('inversion-status').textContent='正在检查引导倒挂…';
  $('inversion-status').className='';
  $('inversion-source').textContent=inDraft ? '检查范围：全部关卡 · 当前未保存的编辑草稿' : '检查范围：全部关卡 · 最新已保存的关卡序列';
  $('inversion-table-wrap').hidden=true; $('inversion-pending').hidden=true; $('inversion-notes').hidden=true;
  $('inversion-rows').replaceChildren(); $('inversion-pending-rows').replaceChildren(); $('inversion-notes-list').replaceChildren();
  $('inversion-notes').open=false;
  $('inversion-dialog').showModal();
  try {
    let snapshot;
    if (inDraft) {
      snapshot=Object.fromEntries(draft.map((entry,index)=>[index+1,entry]));
    } else {
      const response=await fetch('/levels/api/levels',{cache:'no-store',signal:controller.signal});
      if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) {
        throw new Error('无法读取关卡数据，请确认服务正常并重新登录后再检查。');
      }
      snapshot=await response.json();
    }
    if (request !== inversionCheckRequest || !$('inversion-dialog').open) return;
    const result=checkGuideInversions(snapshot);
    const uncertain=result.pending.length || result.issues.length || result.unresolved.length || result.limitations.length;
    if (result.inversions.length) {
      const count=new Set(result.inversions.map(row=>row.id)).size;
      $('inversion-status').textContent=`发现 ${count} 个倒挂关卡，共 ${result.inversions.length} 项引导倒挂。`;
      $('inversion-status').className='inversion-warning';
      renderInversionRows($('inversion-rows'),result.inversions,true);
      $('inversion-table-wrap').hidden=false;
    } else if (uncertain) {
      $('inversion-status').textContent='未发现已确认的引导倒挂，以下信息仍需确认。';
    } else {
      $('inversion-status').textContent='无引导倒挂';
      inversionClickAnywhere=true;
    }
    if (result.pending.length) {
      renderInversionRows($('inversion-pending-rows'),result.pending,false);
      $('inversion-pending').hidden=false;
    }
    if (result.issues.length || result.unresolved.length || result.limitations.length) {
      const notes=[...result.issues,...result.unresolved,...result.limitations];
      $('inversion-notes-summary').textContent=`待补充或确认的信息（${notes.length} 条）`;
      const fragment=document.createDocumentFragment();
      for (const note of notes) {const li=document.createElement('li');li.textContent=note;fragment.append(li);}
      $('inversion-notes-list').append(fragment); $('inversion-notes').hidden=false;
    }
  } catch (error) {
    if (request !== inversionCheckRequest || controller.signal.aborted) return;
    $('inversion-status').textContent=error.message || '检查失败，请稍后重试。';
    $('inversion-status').className='inversion-warning';
  }
};
$('inversion-close').onclick=()=>$('inversion-dialog').close();
$('inversion-dialog').onclick=event=>{
  if (inversionClickAnywhere || event.target === $('inversion-dialog')) $('inversion-dialog').close();
};
$('inversion-dialog').onclose=()=>{
  inversionCheckRequest++; inversionController?.abort(); inversionClickAnywhere=false;
};

async function checkNas() {
  const warning=$('nas-warning');
  try {
    const response=await fetch('/levels/api/nas-status',{cache:'no-store'}); if(!response.ok) throw Error(); const status=await response.json();
    if(!status.mounted){warning.textContent='NAS 未连接：请先连接 ArtPuzzle，关卡图片才能正常显示。';warning.hidden=false;}
    else if(!status.directoryAvailable){warning.textContent=`NAS 已连接，但找不到素材目录 ${status.imageRoot}，请检查目录。`;warning.hidden=false;}
    else {warning.hidden=true; warning.textContent='';}
  } catch {warning.textContent='无法检查 NAS 状态，请确认关卡工具服务正在运行并已更新。';warning.hidden=false;}
}
checkNas(); setInterval(checkNas,30000);

let unlockClicks=0, unlockTimer;
$('gallery-unlock').onclick=()=>{
  if(editing) return;
  clearTimeout(unlockTimer); unlockClicks++;
  if(unlockClicks>=6){$('edit').hidden=false;unlockClicks=0;}
  else unlockTimer=setTimeout(()=>{unlockClicks=0;},3000);
};

$('clean-mode').onclick=()=>{const active=$('grid').classList.toggle('clean-view');$('clean-mode').setAttribute('aria-pressed',String(active));$('clean-mode').textContent=active?'退出纯净模式':'纯净模式';};

function clearLevelRange() {
  levelRange = null;
  $('level-range-form').reset();
  $('level-range-status').textContent = '';
  $('level-range-clear').hidden = true;
}
function setLevelRangeOpen(open) {
  $('level-range-form').hidden = !open;
  $('level-range-toggle').setAttribute('aria-expanded', String(open));
  $('level-range-toggle').setAttribute('aria-pressed', String(open));
  $('level-range-toggle').closest('.gallery').classList.toggle('range-open', open);
  if (open) $('level-range-start').focus({ preventScroll: true });
  else clearLevelRange();
}
$('level-range-toggle').onclick = () => {
  if (editing) return;
  const open = $('level-range-form').hidden, hadRange = !!levelRange;
  setLevelRangeOpen(open);
  if (!open && hadRange) render({ progressive: true });
};
$('level-range-form').onsubmit = event => {
  event.preventDefault();
  if (editing) return;
  const first = $('level-range-start').value.trim(), last = $('level-range-end').value.trim();
  const start = Number(first), end = Number(last);
  if (!/^\d+$/.test(first) || !/^\d+$/.test(last) ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end > 1500 || start > end) {
    alert('请输入 1～1500 的整数关卡序号，起始关不能大于截止关。');
    return;
  }
  levelRange = { start, end };
  $('level-range-status').textContent = `当前选区：第 ${start}～${end} 关（包含首尾）`;
  $('level-range-clear').hidden = false;
  render({ progressive: true });
};
$('level-range-clear').onclick = () => { clearLevelRange(); render({ progressive: true }); };

$('export-levels').onclick=()=>{$('export-dialog').showModal();};
$('export-close').onclick=$('export-cancel').onclick=()=>$('export-dialog').close();
document.querySelectorAll('input[name="export-range"]').forEach(input=>input.addEventListener('change',()=>{$('export-range-fields').hidden=document.querySelector('input[name="export-range"]:checked').value!=='custom';}));
$('export-form').onsubmit=async e=>{
  e.preventDefault();const custom=document.querySelector('input[name="export-range"]:checked').value==='custom';const start=custom?Number($('export-start').value):1,end=custom?Number($('export-end').value):1500;
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end>1500||start>end || (custom && (!$('export-start').value || !$('export-end').value))){alert('请输入 1～1500 的有效关卡区间，起始关不能大于截止关。');return;}
  const button=$('export-form').querySelector('[type="submit"]');button.disabled=true;
  try {
    const response=await fetch('/levels/api/levels',{cache:'no-store'});
    if(!response.ok || (response.headers.get('content-type')||'').indexOf('application/json')<0) throw Error('无法读取关卡数据，请确认服务正常并重新登录。');
    const current=await response.json();
    if(!current || typeof current!=='object' || Array.isArray(current)) throw Error('关卡数据格式异常，无法导出。');
    const cell=value=>'"'+String(value??'').replace(/"/g,'""')+'"';
    const tagCodes=new Map([['normal',0],['hard',1],['super hard',2]]);
    const rows=[['关卡序号','实际关卡数字ID','关卡地址','关卡机制','引导关类型','关卡难度标签']];
    for (let id = start; id <= end; id++) {
      const entry = current[id], path = pathOf(entry);
      const data = entry && typeof entry === 'object' ? entry : {};
      const selectedMechanisms = Array.isArray(data.mechanism) ? data.mechanism.filter(Boolean) : (data.mechanism ? [data.mechanism] : []);
      const guideType = data.guide === '是' ? (data.guideNote || '') : '';
      rows.push([id, data.actualLevelId ?? '', path, selectedMechanisms.join('、'), guideType, tagCodes.get(data.levelTag) ?? '']);
    }
    const csv='\ufeff'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=custom?`关卡序列_${start}-${end}.csv`:'关卡序列_全部.csv';document.body.append(link);link.click();link.remove();$('export-dialog').close();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }catch(error){alert(error.message || '导出失败，请检查服务连接后重试。');}finally{button.disabled=false;}
};

let copyPathTimer;
$('copy-info-path').onclick=async()=>{
  const button=$('copy-info-path'),path=$('info-path').textContent;
  if(!path)return;
  try {
    if(navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(path);
    else {
      const temp=document.createElement('textarea');
      temp.value=path;
      temp.style.position='fixed';
      temp.style.opacity='0';
      temp.setAttribute('readonly','');
      // Keep the selection inside the modal, where the browser allows focus.
      $('info-dialog').append(temp);
      try {
        temp.focus({preventScroll:true});
        temp.select();
        temp.setSelectionRange(0,path.length);
        if(document.activeElement!==temp || !document.execCommand('copy')) throw Error('copy failed');
      } finally {
        temp.remove();
        button.focus({preventScroll:true});
      }
    }
    clearTimeout(copyPathTimer);button.textContent='已复制成功';copyPathTimer=setTimeout(()=>{button.textContent='复制路径';},2000);
  }catch{alert('复制失败，请手动选择并复制图片路径。');}
};
