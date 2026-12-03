import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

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
    const { palette, levels } = JSON.parse(content);
    const previews = new Map();
    const summary = levels.map(({ id, width, height, active, colors, pixels }) => {
      previews.set(Number(id), JSON.stringify(pixels));
      return { id, width, height, active, colors };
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
  let cache;
  let loading;

  return async function getCatalog(source) {
    const version = fileVersion(await lstat(source, { bigint: true }));
    if (cache?.version === version) return cache.catalog;
    if (loading?.version === version) return loading.result;

    const job = { version, result: startCatalogLoad(source, version) };
    loading = job;
    try {
      const catalog = await job.result;
      if (loading === job) cache = { version, catalog };
      return catalog;
    } finally {
      if (loading === job) loading = undefined;
    }
  };
}

if (!isMainThread) {
  const { source, version } = workerData;
  parentPort.postMessage(await readCatalog(source, version));
}
