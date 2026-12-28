const storage = document.getElementById('storage-usage');
const total = document.getElementById('storage-usage-total');
const status = document.getElementById('storage-usage-status');
const records = document.getElementById('storage-usage-records');
const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
const sizeFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
let activeRequest = null, requestVersion = 0;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
  return `${sizeFormat.format(bytes / 1024 ** unit)} ${units[unit]}`;
}

async function loadStorageUsage() {
  if (activeRequest) return;
  const version = ++requestVersion;
  const controller = new AbortController();
  activeRequest = controller;
  const timer = setTimeout(() => controller.abort(), 5000);
  status.textContent = '正在读取记录文件大小…';
  status.hidden = false;
  try {
    const response = await fetch('/api/storage-usage', {
      headers: { 'X-GemCrew-Console': '1' }, cache: 'no-store', signal: controller.signal,
    });
    if (!response.ok) throw new Error('无法读取记录文件大小，请关闭后重试。');
    const data = await response.json();
    if (version !== requestVersion) return;
    total.textContent = formatSize(data.totalBytes);
    total.title = `${data.totalBytes.toLocaleString('zh-CN')} 字节`;

    const rows = [];
    for (const { label, bytes } of data.records) {
      const term = document.createElement('dt');
      const size = document.createElement('dd');
      term.textContent = label;
      size.textContent = formatSize(bytes);
      size.title = `${bytes.toLocaleString('zh-CN')} 字节`;
      size.className = 'storage-usage-size';
      rows.push(term, size);
    }
    records.replaceChildren(...rows);
    records.hidden = false;
    status.hidden = true;
  } catch {
    if (version !== requestVersion) return;
    total.textContent = '—';
    total.removeAttribute('title');
    records.hidden = true;
    status.textContent = controller.signal.aborted ? '读取记录文件大小超时，请关闭后重试。' : '无法读取记录文件大小，请关闭后重试。';
  } finally {
    clearTimeout(timer);
    if (activeRequest === controller) activeRequest = null;
  }
}

function cancelStorageRead() {
  requestVersion++;
  activeRequest?.abort();
  activeRequest = null;
}

storage.addEventListener('toggle', () => {
  if (storage.open) loadStorageUsage();
  else cancelStorageRead();
});
document.addEventListener('click', event => {
  if (storage.open && !storage.contains(event.target)) storage.open = false;
});
storage.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !storage.open) return;
  storage.open = false;
  storage.querySelector('summary').focus();
});
window.addEventListener('pagehide', cancelStorageRead);
loadStorageUsage();
