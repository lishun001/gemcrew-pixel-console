const storage = document.getElementById('storage-usage');
const total = document.getElementById('storage-usage-total');
const status = document.getElementById('storage-usage-status');
const records = document.getElementById('storage-usage-records');
const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
const sizeFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
let loading = false;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
  return `${sizeFormat.format(bytes / 1024 ** unit)} ${units[unit]}`;
}

async function loadStorageUsage() {
  if (loading) return;
  loading = true;
  status.textContent = '正在读取记录文件大小…';
  status.hidden = false;
  try {
    const response = await fetch('/api/storage-usage', { headers: { 'X-GemCrew-Console': '1' } });
    if (!response.ok) throw new Error('无法读取记录文件大小，请关闭后重试。');
    const data = await response.json();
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
    total.textContent = '—';
    total.removeAttribute('title');
    records.hidden = true;
    status.textContent = '无法读取记录文件大小，请关闭后重试。';
  } finally {
    loading = false;
  }
}

storage.addEventListener('toggle', () => {
  if (storage.open) loadStorageUsage();
});
document.addEventListener('click', event => {
  if (storage.open && !storage.contains(event.target)) storage.open = false;
});
storage.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !storage.open) return;
  storage.open = false;
  storage.querySelector('summary').focus();
});
loadStorageUsage();
