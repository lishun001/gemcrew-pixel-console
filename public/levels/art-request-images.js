import { guardedFetch as fetch } from '../network-guard.js?v=network2';
import { competitorNames } from './competitor-preview.js';

export function imageInfo(path) {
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

export function makeDetails(info = {}, missing = '无法识别') {
  const details = document.createElement('div');
  details.className = 'compare-details';
  updateDetails(details, info, missing);
  return details;
}

export function updateDetails(details, info, missing = '无法识别') {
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

export function placeholder(wrap, message) {
  const text = document.createElement('span');
  text.className = 'placeholder';
  text.textContent = message;
  wrap.append(text);
}

export function showMissingInfo(side, info) {
  side.querySelector('.art-request-data-warning')?.remove();
  const missing = [['方块数量', info.cells], ['颜色数', info.color], ['图大小', info.size]]
    .filter(([, value]) => value == null).map(([label]) => label);
  if (!missing.length) return;
  const note = document.createElement('p');
  note.className = 'art-request-data-warning';
  note.textContent = `缺少${missing.join('、')}：文件名未提供完整数据。`;
  side.append(note);
}

export function readReferenceInfo(image, info, path) {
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

export async function setImageSource(image, path) {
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

export function makeSide(label, path, levelId, source = null) {
  const side = document.createElement('div');
  side.className = 'compare-side';
  const title = document.createElement('div');
  title.className = 'compare-label';
  title.textContent = label;
  const imageWrap = document.createElement('div');
  imageWrap.className = 'image-wrap';
  const uploaded = source?.type === 'upload';
  const infoPath = uploaded ? source.originalName || source.name : path;
  const info = imageInfo(infoPath);
  const competitor = source?.type === 'competitor';
  const details = makeDetails(info, competitor ? '正在读取' : uploaded ? '—' : path ? '无法识别' : '—');
  if (competitor) {
    const canvas = document.createElement('canvas');
    canvas.className = 'art-request-competitor-canvas';
    canvas.dataset.levelId = source.levelId;
    canvas.dataset.project = source.project ?? 'foodhunt';
    canvas.setAttribute('aria-label', `${competitorNames[canvas.dataset.project]} 第 ${source.levelId} 关美术参考图`);
    imageWrap.append(canvas);
  } else if (path || uploaded) {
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
          const extracted = readReferenceInfo(image, info, infoPath);
          updateDetails(details, extracted); showMissingInfo(side, extracted);
        } catch { showMissingInfo(side, info); }
      };
    }
    if (uploaded) image.src = '/levels/api/art-requests/reference?name=' + encodeURIComponent(source.name);
    else setImageSource(image, path).catch(() => { if (image.isConnected) image.onerror(); });
    imageWrap.append(image);
  } else {
    placeholder(imageWrap, label === '美术制作图' ? '图片暂未制作' : '未配置参考图');
  }
  side.append(title, imageWrap, details);
  if (path && !competitor) showMissingInfo(side, info);
  return side;
}
