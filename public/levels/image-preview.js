// Image inspection is independent of saved level state.
export function readPreviewGrid(image, dimensions) {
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

export function connectedPreviewPixels(grid, column, row) {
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


export function createImagePreview({ dialog, image, selection, count }) {
  const elements = {
    'image-preview-dialog': dialog, 'image-preview': image,
    'pixel-selection': selection, 'pixel-count': count,
  };
  const $ = id => elements[id];
  let previewGrid = null, previewRegion = null, previewPress = null;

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
  const resizeObserver = new ResizeObserver(() => {
    if ($('image-preview-dialog').open) drawPreviewRegion();
  });
  resizeObserver.observe($('image-preview'));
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

  return openImagePreview;
}
