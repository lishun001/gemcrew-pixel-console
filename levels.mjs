import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createCompetitorCatalog } from './competitor-catalog.mjs';
import { httpError, readBody } from './http.mjs';

const runCommand = promisify(execFile);
const legacyImageRoot = '/Volumes/ArtPuzzle/GemCrew/pixel';
const imageTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.gif', 'image/gif'],
]);

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function writeAtomic(file, content) {
  const temporary = file + '.tmp';
  try {
    await writeFile(temporary, content, { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function streamFile(response, filename, contentType) {
  if (response.destroyed) return;
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw httpError(404, '找不到文件。');
    if (response.destroyed) return;
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': info.size });
    const stream = file.createReadStream();
    try {
      await pipeline(stream, response);
    } finally {
      stream.destroy();
    }
  } finally {
    await file.close();
  }
}

export function levelRecordPaths(dataDirectory) {
  return {
    levelsFile: path.join(dataDirectory, 'levels.json'),
    historyFile: path.join(dataDirectory, 'history.jsonl'),
    backupDirectory: path.join(dataDirectory, '数据备份'),
  };
}

export function createLevelConsole({
  dataDirectory, nasMountPoint, nasIsMounted, isWithin, sendJson,
}) {
  const { levelsFile, historyFile, backupDirectory } = levelRecordPaths(dataDirectory);
  const pendingFile = path.join(dataDirectory, 'pending-save.json');
  const imageRoot = path.join(nasMountPoint, 'GemCrew', 'pixel');
  const catalogPath = path.join('GemCrew', 'foodhunt', 'competitor-data.json');
  const getCompetitorCatalog = createCompetitorCatalog();
  let dataQueue = Promise.resolve();

  async function backup(reason) {
    const filenames = ['levels.json', 'history.jsonl'];
    const present = await Promise.all(filenames.map(async name => {
      try {
        if (!(await stat(path.join(dataDirectory, name))).isFile()) throw new Error('关卡数据路径必须是文件。');
        return true;
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    }));
    const files = filenames.filter((_, index) => present[index]);
    if (!files.length) return;

    await mkdir(backupDirectory, { mode: 0o700, recursive: true });
    const stamp = new Date().toISOString().replaceAll(':', '-');
    const id = randomBytes(4).toString('hex');
    const archive = path.join(backupDirectory, `${stamp}-${reason}-${id}.zip`);
    const temporary = archive + '.tmp';
    try {
      await runCommand('zip', ['-q', temporary, ...files], { cwd: dataDirectory, timeout: 30000 });
      await rename(temporary, archive);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  // 保存中断后，从原历史偏移重新追加同一条记录，再写入关卡文件。
  async function finishPendingSave() {
    const pending = await readOptional(pendingFile);
    if (pending === null) return;
    const { data, record, historySize } = JSON.parse(pending);
    const history = await open(historyFile, 'a', 0o600);
    try {
      const { size } = await history.stat();
      if (size < historySize) throw new Error('关卡历史文件已被替换，无法恢复上次保存。');
      if (size > historySize) await history.truncate(historySize);
      await history.writeFile(JSON.stringify(record) + '\n');
    } finally {
      await history.close();
    }
    await writeAtomic(levelsFile, JSON.stringify(data, null, 2) + '\n');
    await rm(pendingFile);
  }

  const ready = (async () => {
    await finishPendingSave();
    await backup('startup');
    return true;
  })().catch(error => {
    console.error('关卡管理初始化失败：' + error.message);
    return null;
  });

  function useData(action) {
    const work = dataQueue.then(async () => {
      if (!await ready) throw httpError(503, '关卡数据暂不可用，请联系管理员检查数据和备份。');
      await finishPendingSave();
      return action();
    });
    dataQueue = work.catch(() => {});
    return work;
  }

  async function saveLevels(request, data) {
    const previous = JSON.parse((await readOptional(levelsFile)) ?? '{}');
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(previous)) + '"') {
      throw httpError(409, '其他人已修改关卡，请刷新后重试。');
    }

    const ids = [...new Set([...Object.keys(previous), ...Object.keys(data)])].sort((a, b) => Number(a) - Number(b));
    const changes = ids.filter(id => !isDeepStrictEqual(previous[id], data[id]))
      .map(id => ({ id, before: previous[id] ?? null, after: data[id] ?? null }));
    if (!changes.length) return;

    await backup('before-save');
    let historySize = 0;
    try {
      historySize = (await stat(historyFile)).size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const record = {
      version: 1,
      time: new Date().toISOString(),
      ip: request.socket.remoteAddress,
      action: request.headers['x-level-action'] ?? 'save',
      changes,
    };
    await writeAtomic(pendingFile, JSON.stringify({ data, record, historySize }));
    await finishPendingSave();
  }

  async function serveImage(response, value) {
    if (!value || !path.isAbsolute(value) || value.includes('\0')) throw httpError(400, '图片路径无效。');
    const normalized = path.resolve(value);
    const filename = isWithin(legacyImageRoot, normalized) ?
      path.join(imageRoot, path.relative(legacyImageRoot, normalized)) : normalized;
    const type = imageTypes.get(path.extname(filename).toLowerCase());
    if (!type || !isWithin(imageRoot, filename)) throw httpError(400, '图片路径无效。');

    const mount = await realpath(nasMountPoint);
    const canonicalRoot = path.join(mount, 'GemCrew', 'pixel');
    const source = await realpath(filename);
    if (!isWithin(canonicalRoot, source) || !imageTypes.has(path.extname(source).toLowerCase())) {
      throw httpError(400, '图片路径无效。');
    }
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    await streamFile(response, source, type);
  }

  async function competitorSource() {
    const mount = await realpath(nasMountPoint);
    const source = await realpath(path.join(nasMountPoint, catalogPath));
    if (source !== path.join(mount, catalogPath)) throw new Error('竞品文件路径无效。');
    return source;
  }

  async function serveCompetitorData(response, url) {
    if (url.pathname === '/levels/api/competitor-data') {
      try {
        return await streamFile(response, await competitorSource(), 'application/json; charset=utf-8');
      } catch {
        throw httpError(503, '无法读取 NAS 上的竞品关卡数据。');
      }
    }

    const isPreview = url.pathname.endsWith('/previews');
    const ids = url.searchParams.getAll('id');
    if (isPreview && (!ids.length || ids.length > 64 || ids.some(id => !/^\d{1,9}$/.test(id)))) {
      throw httpError(400, '竞品预览关卡无效。');
    }

    let catalog;
    try {
      catalog = await getCompetitorCatalog(await competitorSource());
    } catch {
      throw httpError(503, '无法读取 NAS 上的竞品关卡数据。');
    }
    if (!isPreview) return sendJson(response, 200, catalog.summary);
    if (url.searchParams.get('revision') !== catalog.summary.revision) {
      throw httpError(409, '竞品数据已更新，请保存或取消编辑后刷新页面。');
    }
    const previews = [];
    for (const id of new Set(ids.map(Number))) {
      const pixels = catalog.previews.get(id);
      if (pixels === undefined) throw httpError(404, '找不到竞品关卡。');
      // 像素数组已在后台完成 JSON 编码，直接拼接本批次。
      previews.push(`[${id},${pixels}]`);
    }
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return response.end(`[${previews.join(',')}]`);
  }

  return async function handleLevels(request, response, url) {
    const route = url.pathname;
    const method = request.method;

    if (route === '/levels/api/levels' && method === 'POST') {
      const body = await readBody(request, 1000000);
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        throw httpError(400, '关卡数据格式无效。');
      }
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          Object.keys(data).some(id => !/^[1-9]\d{0,3}$/.test(id) || Number(id) > 1500)) {
        throw httpError(400, '关卡数据格式无效。');
      }
      await useData(() => saveLevels(request, data));
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return response.end('ok');
    }

    if (method !== 'GET') throw httpError(405, '请求方式无效。');
    if (route === '/levels/api/levels') {
      const data = await useData(async () => JSON.parse((await readOptional(levelsFile)) ?? '{}'));
      response.setHeader('ETag', '"' + hash(JSON.stringify(data)) + '"');
      return sendJson(response, 200, data);
    }
    if (route === '/levels/api/history') {
      const history = (await useData(() => readOptional(historyFile))) ?? '';
      const records = [];
      for (const line of history.trim().split('\n').reverse()) {
        if (!line) continue;
        try {
          records.push(JSON.parse(line));
        } catch {
          // 旧版历史文件可能含有损坏的行，继续读取其他记录。
        }
      }
      return sendJson(response, 200, records);
    }
    if (route === '/levels/api/nas-status') {
      const mounted = await nasIsMounted().catch(() => false);
      const directoryAvailable = mounted && await stat(imageRoot).then(info => info.isDirectory(), () => false);
      return sendJson(response, 200, { mounted, directoryAvailable, imageRoot });
    }
    if (route === '/levels/api/image') return serveImage(response, url.searchParams.get('path'));
    if (route === '/levels/api/competitor-data' ||
        route === '/levels/api/competitor-data/summary' ||
        route === '/levels/api/competitor-data/previews') {
      return await serveCompetitorData(response, url);
    }

    throw httpError(404, '找不到关卡接口。');
  };
}
