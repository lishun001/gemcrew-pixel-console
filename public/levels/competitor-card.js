function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function preview(level, index) {
  const wrap = element('div', 'image-wrap');
  const canvas = element('canvas', 'competitor-canvas');
  canvas.dataset.index = index;
  canvas.setAttribute('aria-label', `第 ${level.id} 关图片`);
  wrap.append(canvas);
  return { wrap, canvas };
}

function compareDetails(cells, size, color) {
  const details = element('div', 'compare-details');
  for (const [label, value] of [['方块数量', cells], ['颜色数', color], ['图大小', size]]) {
    const line = document.createElement('div');
    line.append(element('span', '', label), element('strong', '', value));
    details.append(line);
  }
  return details;
}

export function createCompetitorCard({ level, index, onInfo }) {
  const card = element('article', 'card');
  const { wrap, canvas } = preview(level, index);
  const body = element('div', 'card-body');
  const title = element('div', 'card-title');
  const name = element('div', '', `第 ${level.id} 关`);
  const info = element('button', 'info-button', 'ⓘ');
  info.setAttribute('aria-label', `查看第 ${level.id} 关信息`);
  info.onclick = onInfo;
  name.append(info); title.append(name);
  body.append(title, element('div', 'card-details', `${level.active} 格　${level.colors} 色`));
  card.append(wrap, body);
  return { card, canvas };
}

function ownImageSide({ level, entry, editing, onAdd, onMove, onDragStart, onDragEnd }) {
  const side = element('div', 'compare-side');
  const wrap = element('div', 'image-wrap');
  const path = typeof entry === 'string' ? entry : entry?.path;
  if (path) {
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.alt = `GemCrew 第 ${level.id} 关`;
    image.src = '/levels/api/image?path=' + encodeURIComponent(path);
    image.onerror = () => {
      image.remove();
      wrap.append(element('span', 'placeholder', '图片无法读取'));
    };
    wrap.append(image);
  } else wrap.append(element('span', 'placeholder', '暂未配置图片'));

  if (editing && level.id <= 1500) {
    wrap.classList.add('compare-edit-target');
    wrap.ondragover = event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; };
    wrap.ondrop = event => { event.preventDefault(); onMove(level.id - 1); };
    if (path) {
      wrap.draggable = true;
      wrap.ondragstart = event => {
        onDragStart(level.id - 1);
        event.dataTransfer.setData('text/plain', String(level.id - 1));
        event.dataTransfer.effectAllowed = 'move';
      };
      wrap.ondragend = onDragEnd;
    }
  }
  if (!path && level.id >= 1 && level.id <= 1500) {
    wrap.classList.add('empty-entry');
    wrap.setAttribute('role', 'button'); wrap.tabIndex = 0;
    wrap.setAttribute('aria-label', `添加第 ${level.id} 关图片`);
    wrap.onclick = onAdd;
    wrap.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onAdd(); }
    };
  }
  side.append(element('div', 'compare-label', 'GEMCREW'), wrap);
  const parts = (path || '').split('/').pop().replace(/\.[^.]+$/, '').split('_');
  const valid = parts[0] === 'pattern' && [2, 3, 4, 5].every(index => /^\d+$/.test(parts[index] || ''));
  const missing = path ? '无法识别' : '未配置';
  side.append(compareDetails(valid ? parts[2] : missing, valid ? `${parts[3]} × ${parts[4]}` : missing,
    valid ? `${parts[5]} 色` : missing));
  if (entry && typeof entry === 'object' && entry.imageNote) {
    const note = element('div', 'compare-image-note');
    note.append(element('strong', '', '图片备注'), element('div', '', entry.imageNote));
    side.append(note);
  }
  return side;
}

export function createComparisonCard(options) {
  const { level, index, review, editing, projectName, artButton, onReview } = options;
  const card = element('section', 'compare-pair');
  const heading = element('div', 'compare-heading');
  const reviewGroup = element('div', 'compare-review-group');
  const status = review?.status || 'unselected';
  const button = element('button', 'compare-review-button ' + status,
    { confirmed: '✓', revision: '✎', modified: '改' }[status] || '?');
  button.type = 'button';
  button.setAttribute('aria-label', `第 ${level.id} 关确认状态：${{ confirmed: '已确认', revision: '待修改', modified: '已修改' }[status] || '待定'}`);
  button.title = button.getAttribute('aria-label');
  button.disabled = editing || level.id > 1500;
  if (level.id > 1500) button.title = 'GemCrew 仅支持第 1～1500 关，当前只展示竞品图片';
  button.onclick = onReview;
  if (status === 'revision' && review.note) {
    const note = element('span', 'compare-review-note', review.note);
    note.title = review.note;
    reviewGroup.append(note);
  }
  reviewGroup.append(artButton, button);
  heading.append(element('span', '', `第 ${level.id} 关`), reviewGroup);
  const columns = element('div', 'compare-columns');
  const competitor = element('div', 'compare-side');
  const { wrap, canvas } = preview(level, index);
  competitor.append(element('div', 'compare-label', projectName), wrap,
    compareDetails(level.active, `${level.width} × ${level.height}`, `${level.colors} 色`));
  columns.append(ownImageSide(options), competitor);
  card.append(heading, columns);
  return { card, canvas };
}
