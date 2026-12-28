import { hasLevelInfo } from './level-model.js';

const difficultyNames = { '无卡点': 'easy', '微难': 'mild', '困难': 'hard', '超级难': 'super', '变态难': 'extreme' };

function activateWithKeyboard(event, action) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  action();
}

export function createLevelCard({ i, entry, path, m }, actions) {
  const editing = actions.editing;
  const currentEntry = () => actions.currentEntry(i, entry);
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.levelId = i;
  if (editing) {
    card.classList.add('editing');
    card.draggable = true;
    card.ondragstart = event => {
      actions.startDrag(i - 1);
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(i - 1));
      card.classList.add('dragging');
    };
    card.ondragend = () => { actions.endDrag(); card.classList.remove('dragging'); };
    card.ondragover = event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; };
    card.ondrop = event => { event.preventDefault(); actions.moveTo(i - 1); };
  }

  const wrap = document.createElement('div');
  wrap.className = 'image-wrap';
  if (editing && path) {
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'delete-card'; remove.textContent = '删除';
    remove.onclick = () => actions.remove(i);
    wrap.append(remove);
  }
  if (path) {
    const image = document.createElement('img');
    image.alt = `第 ${i} 关图片`;
    image.loading = 'lazy';
    image.src = '/levels/api/image?path=' + encodeURIComponent(path);
    image.onerror = () => {
      image.remove();
      const error = document.createElement('div');
      error.className = 'error'; error.textContent = '图片无法读取，请检查路径';
      wrap.append(error);
    };
    if (!editing) {
      image.setAttribute('role', 'button');
      image.tabIndex = 0;
      image.setAttribute('aria-label', `放大查看第 ${i} 关图片`);
      const open = () => actions.openPreview(image, m);
      image.onclick = open;
      image.onkeydown = event => activateWithKeyboard(event, open);
    }
    wrap.prepend(image);
  } else {
    const placeholder = document.createElement('div');
    placeholder.className = 'placeholder';
    placeholder.innerHTML = '<b>＋</b>暂未配置图片';
    wrap.prepend(placeholder);
    if (!editing) {
      wrap.classList.add('empty-entry');
      wrap.setAttribute('role', 'button');
      wrap.setAttribute('tabindex', '0');
      wrap.setAttribute('aria-label', `为第 ${i} 关录入图片`);
      const open = () => actions.openEditor(i);
      wrap.onclick = open;
      wrap.onkeydown = event => activateWithKeyboard(event, open);
    }
  }

  const body = document.createElement('div');
  body.className = 'card-body';
  const title = document.createElement('div');
  title.className = 'card-title';
  const label = document.createElement('div');
  const planned = hasLevelInfo(entry);
  label.textContent = `第 ${i} 关${path && !planned ? '（未制作）' : ''}`;
  if (path) label.classList.add(planned ? 'level-filled' : 'level-unfilled');
  if (path && !editing) {
    label.classList.add('level-link');
    label.setAttribute('role', 'button');
    label.tabIndex = 0;
    label.setAttribute('aria-label', `录入第 ${i} 关信息`);
    const open = () => actions.openDetails(i, currentEntry());
    label.ondblclick = open;
    label.onkeydown = event => activateWithKeyboard(event, open);
  }
  if (path) {
    const info = document.createElement('button');
    info.type = 'button'; info.className = 'info-button'; info.textContent = 'ⓘ';
    info.setAttribute('aria-label', `查看第 ${i} 关信息`);
    info.onclick = event => { event.stopPropagation(); actions.openInfo(i, editing ? entry : currentEntry()); };
    title.append(info);
    actions.updateUaBadge(title, i, entry);
  }
  title.prepend(label);

  const details = document.createElement('div');
  details.className = 'card-details';
  if (path) {
    const cells = document.createElement('span');
    cells.textContent = m.cells ? `${m.cells} 格` : '格数未知';
    details.append(cells);
    const difficulty = typeof entry === 'object' && entry ? entry.actualDifficulty : '';
    if (difficulty) {
      const badge = document.createElement('span');
      badge.className = 'difficulty-badge difficulty-' + (difficultyNames[difficulty] || 'unknown');
      badge.textContent = difficulty;
      details.append(badge);
    }
    const color = document.createElement('span');
    color.textContent = m.color ? `${m.color} 色` : '颜色未知';
    details.append(color);
  }
  body.append(title, details);
  if (path && entry?.guide === '是') {
    const guide = document.createElement('span');
    guide.className = 'guide-badge'; guide.textContent = '引导关';
    details.prepend(guide);
  }
  if (path && entry?.compareReview?.status === 'revision') {
    const status = document.createElement('div');
    status.className = 'level-image-status'; status.textContent = '图片待修改';
    body.append(status);
  }
  if (path) {
    const feedback = document.createElement('button');
    feedback.type = 'button'; feedback.className = 'feedback-button'; feedback.textContent = '关卡反馈';
    const pending = typeof entry === 'object' && entry && Array.isArray(entry.feedback) &&
      entry.feedback.some(item => !item.review || !['已修改', '不修改'].includes(item.review.status));
    if (pending) {
      const dot = document.createElement('span');
      dot.className = 'feedback-dot'; dot.setAttribute('aria-label', '有待确认反馈');
      feedback.append(dot);
    }
    feedback.disabled = editing;
    feedback.onclick = () => actions.openFeedback(i, currentEntry());
    body.append(feedback);
  } else if (!editing) {
    if (entry && typeof entry === 'object' && entry.imageNote) {
      const text = document.createElement('div');
      text.className = 'image-note-preview'; text.textContent = entry.imageNote;
      body.append(text);
    }
    const note = document.createElement('button');
    note.type = 'button'; note.className = 'feedback-button image-note-button'; note.textContent = '图片备注';
    note.onclick = () => actions.openImageNote(i, entry);
    body.append(note);
  }
  card.append(wrap, body);
  return card;
}
