import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, opendir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createCompetitorCatalog } from './competitor-catalog.mjs';
import { httpError, readBody } from './http.mjs';
import { assertActionActive } from './action-guard.mjs';
import { checkGuideInversions } from './public/levels/guide-inversions.js';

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

async function writeAtomic(file, content, beforeCommit = () => {}) {
  const temporary = file + '.tmp';
  try {
    await writeFile(temporary, content, { mode: 0o600 });
    beforeCommit();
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
  const artRequestsFile = path.join(dataDirectory, 'art-requests.json');
  const imageRoot = path.join(nasMountPoint, 'GemCrew', 'pixel');
  const catalogPaths = {
    foodhunt: path.join('GemCrew', 'foodhunt', 'competitor-data.json'),
    colonyflow: path.join('GemCrew', 'colonyflow', 'colonyflow.html'),
  };
  const getCompetitorCatalog = createCompetitorCatalog();
  let dataQueue = Promise.resolve();

  async function backup(reason) {
    const filenames = ['levels.json', 'history.jsonl', 'art-requests.json'];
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
    const { data, record, historySize, artRequests } = JSON.parse(pending);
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
    if (artRequests) await writeAtomic(artRequestsFile, JSON.stringify(artRequests, null, 2) + '\n');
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

  async function saveLevels(request, data, artRequests) {
    assertActionActive(request);
    const previous = JSON.parse((await readOptional(levelsFile)) ?? '{}');
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(previous)) + '"') {
      throw httpError(409, '其他人已修改关卡，请刷新后重试。');
    }

    const ids = [...new Set([...Object.keys(previous), ...Object.keys(data)])].sort((a, b) => Number(a) - Number(b));
    const changes = ids.filter(id => !isDeepStrictEqual(previous[id], data[id]))
      .map(id => ({ id, before: previous[id] ?? null, after: data[id] ?? null }));
    if (!changes.length) return;

    if (request.headers['x-level-action'] === 'edit-info') {
      const normalizeId = value => String(value ?? '').trim().replace(/^0+(?=\d)/, '');
      for (const { id, before, after } of changes) {
        const actualId = normalizeId(after?.actualLevelId);
        if (!actualId || actualId === normalizeId(before?.actualLevelId)) continue;
        if (!/^\d+$/.test(actualId)) throw httpError(400, '实际关卡数字 ID 只能填写数字。');
        const used = new Set(), conflicts = [];
        for (const [otherId, entry] of Object.entries(data)) {
          if (otherId === id) continue;
          const number = normalizeId(entry?.actualLevelId);
          if (!/^\d+$/.test(number)) continue;
          used.add(number);
          if (number === actualId) conflicts.push(otherId);
        }
        if (conflicts.length) {
          let available = 1;
          while (used.has(String(available))) available++;
          throw httpError(400, `实际关卡数字 ID ${actualId} 已被第 ${conflicts.join('、')} 关占用。推荐最小未占用 ID：${available}。请修改后重新保存。`);
        }
      }
    }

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
    await writeAtomic(pendingFile, JSON.stringify({ data, record, historySize, artRequests }), () => assertActionActive(request));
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

  function imageName(value) {
    const name = value.trim().replace(/^["']|["']$/g, '').split(/[\\/]/).pop();
    const start = name.indexOf('pattern_');
    return start < 0 ? name : name.slice(start);
  }

  async function findLibraryImage(value) {
    const name = imageName(value);
    if (!name.startsWith('pattern_') || name.includes('\0') || !imageTypes.has(path.extname(name).toLowerCase())) {
      throw httpError(400, '请输入包含 pattern_ 文件名的图片路径或名称。');
    }
    const root = await realpath(imageRoot);
    const mount = await realpath(nasMountPoint);
    if (root !== path.join(mount, 'GemCrew', 'pixel')) throw httpError(400, '素材目录路径无效。');
    const directories = [root];
    const matches = [];
    while (directories.length) {
      const directoryPath = await realpath(directories.pop());
      if (!isWithin(root, directoryPath)) throw httpError(400, '图片路径超出素材目录。');
      const directory = await opendir(directoryPath);
      for await (const entry of directory) {
        const filename = path.join(directory.path, entry.name);
        if (entry.isDirectory()) directories.push(filename);
        else if (entry.isFile() && entry.name.normalize('NFC') === name.normalize('NFC')) {
          const source = await realpath(filename);
          if (!isWithin(root, source)) throw httpError(400, '图片路径超出素材目录。');
          matches.push(source);
          if (matches.length > 1) throw httpError(400, '素材库中存在多张同名图片，请先处理同名文件。');
        }
      }
    }
    if (!matches.length) throw httpError(404, '像素素材库中未找到这张图片，请确认文件已放入素材目录。');
    return matches[0];
  }

  async function resolveArtRequestImage(value) {
    if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value) || value.includes('\0')) {
      throw httpError(400, '请填写 NAS 图片的绝对路径。');
    }
    const normalized = path.resolve(value.trim());
    const filename = isWithin(legacyImageRoot, normalized) ?
      path.join(imageRoot, path.relative(legacyImageRoot, normalized)) : normalized;
    if (!imageTypes.has(path.extname(filename).toLowerCase()) || !isWithin(imageRoot, filename)) {
      throw httpError(400, 'NAS 图片路径必须位于 GemCrew/pixel 素材目录内。');
    }
    const mount = await realpath(nasMountPoint);
    const root = await realpath(imageRoot);
    if (root !== path.join(mount, 'GemCrew', 'pixel')) throw httpError(400, '素材目录路径无效。');
    let source;
    try {
      source = await realpath(filename);
    } catch (error) {
      if (error.code === 'ENOENT') throw httpError(404, '找不到这张 NAS 图片。');
      throw error;
    }
    if (!isWithin(root, source) || !imageTypes.has(path.extname(source).toLowerCase())) {
      throw httpError(400, 'NAS 图片路径无效。');
    }
    return path.join(legacyImageRoot, path.relative(root, source));
  }

  async function readArtRequests() {
    const source = await readOptional(artRequestsFile);
    if (source === null) return [];
    const items = JSON.parse(source);
    if (!Array.isArray(items)) throw httpError(503, '美术需求数据格式异常。');
    return items;
  }

  async function saveArtRequest(request, input) {
    const previous = await readArtRequests();
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(previous)) + '"') {
      throw httpError(409, '美术需求已在其他页面更新，请刷新后重试。');
    }
    let image;
    if (input.sourceType === 'nas') {
      image = { type: 'nas', path: await resolveArtRequestImage(input.imagePath) };
    } else if (input.sourceType === 'competitor') {
      const id = Number(input.competitorLevelId);
      if (!Number.isSafeInteger(id) || id < 1) throw httpError(400, '请选择有效的竞品关卡。');
      const project = competitorProject(input.project);
      if (previous.some(item => !item.deletedAt && item.image?.type === 'competitor' &&
          (item.image.project ?? 'foodhunt') === project && Number(item.image.levelId) === id)) return previous;
      let catalog;
      try {
        catalog = await getCompetitorCatalog(await competitorSource(project));
      } catch {
        throw httpError(503, '无法读取竞品关卡，请确认 NAS 连接后重试。');
      }
      if (!catalog.previews.has(id)) throw httpError(404, '找不到该竞品关卡。');
      if (input.competitorRevision !== undefined && input.competitorRevision !== catalog.summary.revision) {
        throw httpError(409, '竞品数据已更新，请刷新并确认图片后重新加入。');
      }
      image = { type: 'competitor', project, levelId: id };
    } else {
      throw httpError(400, '请选择美术参考图来源。');
    }
    const item = {
      id: randomBytes(12).toString('hex'),
      image,
      description: typeof input.description === 'string' ? input.description.trim() : '',
      createdAt: new Date().toISOString(),
    };
    if (input.fromCompare === true && image.type === 'competitor') item.importSource = 'competitor-compare';
    await backup('before-art-request');
    const next = [...previous, item];
    await writeAtomic(artRequestsFile, JSON.stringify(next, null, 2) + '\n', () => assertActionActive(request));
    return next;
  }

  async function saveArtProduction(request, input) {
    const items = await readArtRequests();
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(items)) + '"') {
      throw httpError(409, '美术需求已在其他页面更新，请刷新并确认后重试。');
    }
    let item = items.find(item => item.id === input.requestId);
    if (item?.deletedAt) throw httpError(404, '这条美术需求已删除，请刷新页面。');
    let currentImagePath = item?.production?.imagePath || '';
    if (!item) {
      if (input.requestId) throw httpError(404, '这条美术需求已不存在，请刷新页面。');
      const levels = JSON.parse((await readOptional(levelsFile)) ?? '{}');
      if (request.headers['x-levels-if-match'] !== '"' + hash(JSON.stringify(levels)) + '"') {
        throw httpError(409, '关卡序列已更新，请刷新并确认对应需求后重试。');
      }
      const origin = input.origin;
      const demand = checkGuideInversions(levels).inversions.find(row =>
        row.id === origin?.levelId && row.guideId === origin?.guideId && row.mechanism === origin?.mechanism);
      if (!demand) throw httpError(409, '这条倒挂需求已变化，请刷新并确认后重试。');
      const pathOf = entry => typeof entry === 'string' ? entry : entry?.path || '';
      const entry = levels[demand.id];
      if (entry?.compareReview?.status === 'confirmed') currentImagePath = pathOf(entry);
      if (entry?.compareReview?.status === 'modified') currentImagePath = entry.compareReview.modifiedPath?.trim() || '';
      item = {
        id: randomBytes(12).toString('hex'),
        origin: { type: 'inversion', levelId: demand.id, guideId: demand.guideId, mechanism: demand.mechanism,
          levelPath: pathOf(levels[demand.id]), referencePath: pathOf(levels[demand.guideId]) },
        image: { type: 'nas', path: pathOf(levels[demand.guideId]) },
        description: `${demand.mechanism} · 美术参考：第 ${demand.guideId} 关`,
        createdAt: new Date().toISOString(),
      };
      if (items.some(existing => isDeepStrictEqual(existing.origin, item.origin))) {
        throw httpError(409, '这条需求已有制作记录，请刷新后重试。');
      }
      items.push(item);
    }
    let imagePath = input.action === 'feedback' ? currentImagePath : input.imagePath.trim();
    if (input.action === 'feedback') {
      if (input.status === 'working' && (currentImagePath || (item.production?.status && item.production.status !== 'working'))) {
        throw httpError(400, '请选择已完成或待修改。');
      }
    } else if (/^https?:\/\//i.test(imagePath)) {
      let link;
      try { link = new URL(imagePath); } catch { throw httpError(400, '图片链接无效，请填写完整的 HTTP/HTTPS 图片直链。'); }
      if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password || /[\u0000-\u0020\u007f]/.test(imagePath)) {
        throw httpError(400, '图片链接无效，请勿在链接中包含账号或密码。');
      }
      imagePath = link.href;
    } else {
      if (/^[a-z][a-z\d+.-]*:/i.test(imagePath) && !/^[a-z]:[\\/]/i.test(imagePath)) {
        throw httpError(400, '请填写 HTTP/HTTPS 图片直链、NAS 图片路径或图片文件名。');
      }
      imagePath = await resolveArtRequestImage(path.isAbsolute(imagePath) ? imagePath : await findLibraryImage(imagePath));
    }
    const time = new Date().toISOString();
    const record = { imagePath, action: input.action || 'submit', status: input.action === 'submit' ? 'confirmed' : input.status,
      note: input.action === 'submit' ? '' : input.note.trim(), time, ip: request.socket.remoteAddress };
    item.production = { ...record, history: [...(Array.isArray(item.production?.history) ? item.production.history : []), record] };
    await backup('before-art-production');
    // Current state and its history are written together, so interrupted saves cannot split them.
    await writeAtomic(artRequestsFile, JSON.stringify(items, null, 2) + '\n', () => assertActionActive(request));
    return items;
  }

  async function applyArtProduction(request, input) {
    const items = await readArtRequests();
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(items)) + '"') {
      throw httpError(409, '美术需求已在其他页面更新，请刷新并确认后重试。');
    }
    const item = items.find(item => item.id === input.requestId);
    if (!item || item.deletedAt) throw httpError(404, '这条美术需求已不存在，请刷新页面。');
    if (item.appliedAt) throw httpError(409, '这条美术需求已应用，请刷新页面。');
    const levelId = item.linkedLevelId !== undefined ? item.linkedLevelId :
      item.origin?.type === 'inversion' ? item.origin.levelId : null;
    if (!Number.isInteger(levelId) || levelId < 1 || levelId > 1500) {
      throw httpError(400, '请先为此需求关联关卡。');
    }
    const data = JSON.parse((await readOptional(levelsFile)) ?? '{}');
    const previous = data[levelId];
    if (typeof previous === 'string' ? previous.trim() : previous?.path?.trim()) {
      throw httpError(409, '当前关卡已经有图，无法应用。');
    }
    if (request.headers['x-levels-if-match'] !== '"' + hash(JSON.stringify(data)) + '"') {
      throw httpError(409, '关卡序列已更新，请刷新并确认后重试。');
    }
    let imagePath = item.production?.imagePath;
    if (!imagePath) throw httpError(400, '请先提交美术制作图。');
    if (/^https?:\/\//i.test(imagePath)) {
      try { imagePath = decodeURIComponent(new URL(imagePath).pathname); }
      catch { throw httpError(400, '图片链接无效。'); }
      imagePath = await findLibraryImage(imagePath);
    } else if (!path.isAbsolute(imagePath)) {
      imagePath = await findLibraryImage(imagePath);
    }
    const source = await resolveArtRequestImage(imagePath);
    data[levelId] = { ...(previous && typeof previous === 'object' ? previous : {}), path: source };
    item.appliedAt = new Date().toISOString();
    item.appliedLevelId = levelId;
    await saveLevels({ headers: { ...request.headers, 'if-match': request.headers['x-levels-if-match'],
      'x-level-action': 'apply-art-production' }, socket: request.socket }, data, items);
    return { levels: data, requests: items };
  }

  async function deleteArtRequest(request, input) {
    const items = await readArtRequests();
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(items)) + '"') {
      throw httpError(409, '美术需求已在其他页面更新，请刷新并确认后重试。');
    }
    let item = items.find(item => item.id === input.requestId);
    if (!item) {
      if (input.requestId) throw httpError(404, '这条美术需求已不存在，请刷新页面。');
      const levels = JSON.parse((await readOptional(levelsFile)) ?? '{}');
      if (request.headers['x-levels-if-match'] !== '"' + hash(JSON.stringify(levels)) + '"') {
        throw httpError(409, '关卡序列已更新，请刷新并确认后重试。');
      }
      const origin = input.origin;
      const demand = checkGuideInversions(levels).inversions.find(row =>
        row.id === origin?.levelId && row.guideId === origin?.guideId && row.mechanism === origin?.mechanism);
      if (!demand) throw httpError(409, '这条倒挂需求已变化，请刷新并确认后重试。');
      const pathOf = entry => typeof entry === 'string' ? entry : entry?.path || '';
      const currentOrigin = { type: 'inversion', levelId: demand.id, guideId: demand.guideId, mechanism: demand.mechanism,
        levelPath: pathOf(levels[demand.id]), referencePath: pathOf(levels[demand.guideId]) };
      if (!isDeepStrictEqual(origin, currentOrigin) || items.some(existing => isDeepStrictEqual(existing.origin, currentOrigin))) {
        throw httpError(409, '这条需求已更新，请刷新并确认后重试。');
      }
      item = { id: randomBytes(12).toString('hex'), origin: currentOrigin,
        image: { type: 'nas', path: currentOrigin.referencePath },
        description: `${demand.mechanism} · 美术参考：第 ${demand.guideId} 关`, createdAt: new Date().toISOString() };
      items.push(item);
    }
    if (item.deletedAt) throw httpError(404, '这条美术需求已删除，请刷新页面。');
    await backup('before-art-delete');
    item.deletedAt = new Date().toISOString();
    await writeAtomic(artRequestsFile, JSON.stringify(items, null, 2) + '\n', () => assertActionActive(request));
    return items;
  }

  async function applyModifiedImage(request, input) {
    const data = JSON.parse((await readOptional(levelsFile)) ?? '{}');
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(data)) + '"') {
      throw httpError(409, '其他人已修改关卡，请刷新后确认再应用。');
    }
    const previous = data[input.id];
    if (!previous) throw httpError(400, '该关卡尚未配置，请先录入关卡。');
    const entry = typeof previous === 'string' ? { path: previous } : { ...previous };
    const source = await findLibraryImage(input.modifiedPath);
    const history = Array.isArray(entry.imageHistory) ? [...entry.imageHistory] : [];
    if (entry.path && history.at(-1)?.name !== imageName(entry.path)) history.push({ name: imageName(entry.path) });
    const name = imageName(source);
    if (history.at(-1)?.name !== name) history.push({ name, time: new Date().toISOString() });
    entry.path = source;
    entry.imageHistory = history;
    setCompetitorReview(entry, input.project, { ...competitorReview(entry, input.project), status: 'confirmed', note: input.note, modifiedPath: input.modifiedPath.trim() });
    data[input.id] = entry;
    await saveLevels(request, data);
    return data;
  }

  function competitorProject(value = 'foodhunt') {
    if (!Object.hasOwn(catalogPaths, value)) throw httpError(400, '竞品项目无效。');
    return value;
  }
  function competitorReview(entry, project) {
    return competitorProject(project) === 'foodhunt' ? entry.compareReview : entry.competitorReviews?.colonyflow;
  }
  function setCompetitorReview(entry, project, review) {
    if (competitorProject(project) === 'foodhunt') entry.compareReview = review;
    else entry.competitorReviews = { ...entry.competitorReviews, colonyflow: review };
  }
  async function competitorSource(project = 'foodhunt') {
    const catalogPath = catalogPaths[competitorProject(project)];
    const mount = await realpath(nasMountPoint);
    const source = await realpath(path.join(nasMountPoint, catalogPath));
    if (source !== path.join(mount, catalogPath)) throw new Error('竞品文件路径无效。');
    return source;
  }

  async function serveCompetitorData(response, url) {
    const project = competitorProject(url.searchParams.get('project') ?? 'foodhunt');
    const unavailable = `无法读取 ${project === 'foodhunt' ? 'Food Hunt' : 'Colony Flow'} 数据，请检查 NAS 上的 ${catalogPaths[project]}。`;
    if (url.pathname === '/levels/api/competitor-data' && project === 'foodhunt') {
      try {
        return await streamFile(response, await competitorSource(), 'application/json; charset=utf-8');
      } catch {
        throw httpError(503, unavailable);
      }
    }

    const isPreview = url.pathname.endsWith('/previews');
    const ids = url.searchParams.getAll('id');
    if (isPreview && (!ids.length || ids.length > 64 || ids.some(id => !/^\d{1,9}$/.test(id)))) {
      throw httpError(400, '竞品预览关卡无效。');
    }

    let catalog;
    try {
      catalog = await getCompetitorCatalog(await competitorSource(project));
    } catch {
      throw httpError(503, unavailable);
    }
    if (url.pathname === '/levels/api/competitor-data') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return response.end(`{"palette":${JSON.stringify(catalog.summary.palette)},"levels":[${catalog.summary.levels.map(level =>
        JSON.stringify(level).slice(0, -1) + ',"pixels":' + catalog.previews.get(level.id) + '}').join(',')}]}`);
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

    if (route === '/levels/api/ua-production' && method === 'POST') {
      let input;
      try { input = JSON.parse(await readBody(request, 4096)); }
      catch { throw httpError(400, 'UA素材参数无效。'); }
      if (!input || !/^[1-9]\d{0,3}$/.test(String(input.id)) || Number(input.id) > 1500 ||
          typeof input.done !== 'boolean' || (input.done && !['RAY', 'MAY'].includes(input.producer))) {
        throw httpError(400, '请勾选制作状态并选择制作人 RAY 或 MAY。');
      }
      const entry = await useData(async () => {
        const current = JSON.parse((await readOptional(levelsFile)) ?? '{}');
        const previous = current[input.id];
        const image = typeof previous === 'string' ? previous : previous?.path;
        if (!image) throw httpError(400, '该关卡尚未配置图片，请刷新页面。');
        current[input.id] = { ...(typeof previous === 'object' && previous ? previous : {}),
          path: image, uaProduced: input.done, uaProducer: input.done ? input.producer : '' };
        await saveLevels({ headers: { ...request.headers, 'x-level-action': 'ua-production' }, socket: request.socket }, current);
        return current[input.id];
      });
      return sendJson(response, 200, entry);
    }

    if (route === '/levels/api/art-requests' && method === 'GET') {
      const items = await useData(readArtRequests);
      response.setHeader('ETag', '"' + hash(JSON.stringify(items)) + '"');
      return sendJson(response, 200, items);
    }

    if (route === '/levels/api/art-requests' && method === 'POST') {
      let input;
      try {
        input = JSON.parse(await readBody(request, 16384));
      } catch (error) {
        if (error.status) throw error;
        throw httpError(400, '美术需求参数无效。');
      }
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          !['nas', 'competitor'].includes(input.sourceType) ||
          (input.fromCompare !== undefined && typeof input.fromCompare !== 'boolean') ||
          typeof input.description !== 'string' || Array.from(input.description).length > 2000) {
        throw httpError(400, '请填写有效的美术需求图片和描述。');
      }
      const items = await useData(() => saveArtRequest(request, input));
      response.setHeader('ETag', '"' + hash(JSON.stringify(items)) + '"');
      return sendJson(response, 201, items);
    }

    if (route === '/levels/api/art-requests/details' && method === 'POST') {
      let input;
      try { input = JSON.parse(await readBody(request, 16384)); }
      catch (error) { if (error.status) throw error; throw httpError(400, '需求信息参数无效。'); }
      if (!input || typeof input.requestId !== 'string' || !input.requestId ||
          (input.levelId !== null && (!Number.isInteger(input.levelId) || input.levelId < 1 || input.levelId > 1500)) ||
          typeof input.modificationNote !== 'string' || Array.from(input.modificationNote).length > 2000) {
        throw httpError(400, '关联关卡请填写 1～1500 的整数或留空，美术修改备注最多 2000 字。');
      }
      const items = await useData(async () => {
        const items = await readArtRequests();
        if (request.headers['if-match'] !== '"' + hash(JSON.stringify(items)) + '"') {
          throw httpError(409, '美术需求已在其他页面更新，请关闭弹窗，刷新后重新确认。');
        }
        const item = items.find(item => item.id === input.requestId);
        if (!item || item.deletedAt) throw httpError(404, '这条美术需求已不存在，请刷新页面。');
        item.linkedLevelId = input.levelId;
        item.modificationNote = input.modificationNote.trim();
        await backup('before-art-details');
        await writeAtomic(artRequestsFile, JSON.stringify(items, null, 2) + '\n', () => assertActionActive(request));
        return items;
      });
      response.setHeader('ETag', '"' + hash(JSON.stringify(items)) + '"');
      return sendJson(response, 200, items);
    }

    if (route === '/levels/api/art-requests/delete' && method === 'POST') {
      let input;
      try { input = JSON.parse(await readBody(request, 16384)); }
      catch (error) { if (error.status) throw error; throw httpError(400, '删除需求参数无效。'); }
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          (input.requestId !== undefined && (typeof input.requestId !== 'string' || !input.requestId)) ||
          (!input.requestId && (!input.origin || typeof input.origin !== 'object' || Array.isArray(input.origin)))) {
        throw httpError(400, '请选择需要删除的美术需求。');
      }
      const items = await useData(() => deleteArtRequest(request, input));
      response.setHeader('ETag', '"' + hash(JSON.stringify(items)) + '"');
      return sendJson(response, 200, items);
    }

    if (route === '/levels/api/art-requests/apply' && method === 'POST') {
      let input;
      try { input = JSON.parse(await readBody(request, 16384)); }
      catch (error) { if (error.status) throw error; throw httpError(400, '应用图片参数无效。'); }
      if (!input || typeof input.requestId !== 'string' || !input.requestId) {
        throw httpError(400, '请选择需要应用的美术需求。');
      }
      const data = await useData(() => applyArtProduction(request, input));
      response.setHeader('ETag', '"' + hash(JSON.stringify(data.levels)) + '"');
      response.setHeader('X-Art-Requests-ETag', '"' + hash(JSON.stringify(data.requests)) + '"');
      return sendJson(response, 200, data);
    }

    if (route === '/levels/api/art-requests/production' && method === 'POST') {
      let input;
      try { input = JSON.parse(await readBody(request, 16384)); }
      catch (error) { if (error.status) throw error; throw httpError(400, '制作图参数无效。'); }
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          (input.requestId !== undefined && (typeof input.requestId !== 'string' || !input.requestId)) ||
          (!input.requestId && (!input.origin || typeof input.origin !== 'object')) ||
          (input.action !== undefined && !['submit', 'feedback'].includes(input.action)) ||
          typeof input.imagePath !== 'string' || (input.action !== 'feedback' && !input.imagePath.trim()) || input.imagePath.length > 4000 ||
          !['confirmed', 'revision', 'working'].includes(input.status) ||
          (input.status === 'working' && input.action !== 'feedback') ||
          typeof input.note !== 'string' || Array.from(input.note).length > 2000) {
        throw httpError(400, '请填写制作图链接，选择已完成或待修改，评论最多 2000 字。');
      }
      const items = await useData(() => saveArtProduction(request, input));
      response.setHeader('ETag', '"' + hash(JSON.stringify(items)) + '"');
      return sendJson(response, 200, items);
    }

    if (route === '/levels/api/resolve-image' && method === 'POST') {
      let input;
      try {
        input = JSON.parse(await readBody(request, 16384));
      } catch (error) {
        if (error.status) throw error;
        throw httpError(400, '图片名称参数无效。');
      }
      if (!input || typeof input.name !== 'string' || !input.name.trim()) {
        throw httpError(400, '请填写图片名称。');
      }
      let source;
      try {
        source = await findLibraryImage(input.name);
      } catch (error) {
        if (error.status === 404) throw httpError(404, '库里没有这张图片。');
        throw error;
      }
      const root = await realpath(imageRoot);
      return sendJson(response, 200, { path: path.join(legacyImageRoot, path.relative(root, source)) });
    }

    if (route === '/levels/api/create-from-image' && method === 'POST') {
      let input;
      try {
        input = JSON.parse(await readBody(request, 16384));
      } catch (error) {
        if (error.status) throw error;
        throw httpError(400, '新建关卡参数无效。');
      }
      if (!input || !/^[1-9]\d{0,3}$/.test(String(input.id)) || Number(input.id) > 1500 ||
          typeof input.modifiedPath !== 'string' || !input.modifiedPath.trim()) {
        throw httpError(400, '请输入 1～1500 的有效关卡 ID 和图片路径（名称）。');
      }
      if (input.sourceId !== undefined && (!/^[1-9]\d{0,3}$/.test(String(input.sourceId)) ||
          Number(input.sourceId) > 1500)) {
        throw httpError(400, '原关卡 ID 无效。');
      }
      competitorProject(input.project);
      const data = await useData(async () => {
        const current = JSON.parse((await readOptional(levelsFile)) ?? '{}');
        const previous = current[input.id];
        if (typeof previous === 'string' ? previous.trim() : previous?.path) {
          throw httpError(409, '该id已被占用');
        }
        if (request.headers['if-match'] !== '"' + hash(JSON.stringify(current)) + '"') {
          throw httpError(409, '其他人已修改关卡，请重新打开新建弹窗后再试。');
        }
        const original = current[input.sourceId];
        if (input.sourceId !== undefined && !(typeof original === 'string' ? original.trim() : original?.path)) {
          throw httpError(400, '原关卡尚未配置图片，请刷新页面后重试。');
        }
        const source = await findLibraryImage(input.modifiedPath);
        current[input.id] = { ...(previous && typeof previous === 'object' ? previous : {}), path: source };
        if (input.sourceId !== undefined) {
          const entry = typeof original === 'string' ? { path: original } : { ...original };
          setCompetitorReview(entry, input.project, { ...competitorReview(entry, input.project), status: 'confirmed', modifiedPath: '' });
          current[input.sourceId] = entry;
        }
        await saveLevels(request, current);
        return current;
      });
      response.setHeader('ETag', '"' + hash(JSON.stringify(data)) + '"');
      return sendJson(response, 200, data);
    }

    if (route === '/levels/api/apply-modified-image' && method === 'POST') {
      let input;
      const body = await readBody(request, 16384);
      try {
        input = JSON.parse(body);
      } catch {
        throw httpError(400, '应用图片参数无效。');
      }
      if (!input || !/^[1-9]\d{0,3}$/.test(String(input.id)) || Number(input.id) > 1500 ||
          typeof input.modifiedPath !== 'string' || !input.modifiedPath.trim() || typeof input.note !== 'string') {
        throw httpError(400, '请选择关卡并填写修改后的图片路径（名称）。');
      }
      competitorProject(input.project);
      const data = await useData(() => applyModifiedImage(request, input));
      response.setHeader('ETag', '"' + hash(JSON.stringify(data)) + '"');
      return sendJson(response, 200, data);
    }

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
