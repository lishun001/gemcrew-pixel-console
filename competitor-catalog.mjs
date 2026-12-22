import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';

function fileVersion(info) {
  if (!info.isFile()) throw new Error('竞品数据路径必须是文件。');
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
}

async function readCatalog(source, version) {
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (fileVersion(await file.stat({ bigint: true })) !== version) throw new Error('竞品文件已更新。');
    const content = await file.readFile('utf8');
    if (fileVersion(await file.stat({ bigint: true })) !== version) throw new Error('竞品文件已更新。');
    let data;
    if (source.endsWith('.html')) {
      const embedded = /<script id="competitor-catalog" type="application\/json">([\s\S]*?)<\/script>/.exec(content)?.[1];
      if (!embedded) throw new Error('未找到竞品关卡汇总数据。');
      const envelope = JSON.parse(embedded);
      if (envelope.format !== 1 || envelope.project !== 'colonyflow' || envelope.encoding !== 'gzip-base64' || typeof envelope.data !== 'string') throw new Error('竞品汇总格式无效。');
      data = JSON.parse(gunzipSync(Buffer.from(envelope.data, 'base64'), { maxOutputLength: 128 * 1024 * 1024 }).toString('utf8'));
      if (data.project !== 'colonyflow' || data.coordinate !== 'row-major-bottom-up') throw new Error('竞品汇总项目或坐标格式无效。');
    } else data = JSON.parse(content);
    const { palette, levels } = data;
    if (!palette || typeof palette !== 'object' || !Array.isArray(levels)) throw new Error('竞品关卡格式无效。');
    const previews = new Map();
    const summary = levels.map(({ pixels, ...level }) => {
      const { id, width, height, active, colors } = level;
      if (![id, width, height].every(value => Number.isSafeInteger(value) && value > 0) ||
          !Number.isSafeInteger(active) || active < 0 || active > width * height || !Number.isSafeInteger(colors) || colors < 0 ||
          previews.has(id) || !Array.isArray(pixels) || pixels.length !== active ||
          pixels.some(pixel => !Array.isArray(pixel) || pixel.length !== 2 || !Number.isSafeInteger(pixel[0]) || pixel[0] < 0 || pixel[0] >= width * height || !Object.hasOwn(palette, pixel[1]))) throw new Error('竞品关卡像素或摘要无效。');
      previews.set(Number(id), JSON.stringify(pixels));
      return level;
    });
    const revision = createHash('sha256').update(version).digest('hex');
    return { summary: { revision, palette, levels: summary }, previews };
  } finally {
    await file.close();
  }
}

function startCatalogLoad(source, version) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { source, version } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('读取竞品数据的线程已退出。')));
  });
}

export function createCompetitorCatalog() {
  const cache = new Map();
  const loading = new Map();

  return async function getCatalog(source) {
    const version = fileVersion(await lstat(source, { bigint: true }));
    if (cache.get(source)?.version === version) return cache.get(source).catalog;
    if (loading.get(source)?.version === version) return loading.get(source).result;

    const job = { version, result: startCatalogLoad(source, version) };
    loading.set(source, job);
    try {
      const catalog = await job.result;
      if (loading.get(source) === job) cache.set(source, { version, catalog });
      return catalog;
    } finally {
      if (loading.get(source) === job) loading.delete(source);
    }
  };
}

if (!isMainThread) {
  const { source, version } = workerData;
  parentPort.postMessage(await readCatalog(source, version));
}
