import { randomBytes } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { httpError, readBody } from './http.mjs';
import { assertActionActive } from './action-guard.mjs';
import { checkGuideInversions } from './public/levels/guide-inversions.js';
import { createLevelStore, hash, readOptional, writeAtomic } from './level-store.mjs';
import { createLevelImages, imageName, legacyImageRoot } from './level-images.mjs';
import { createLevelCompetitors, competitorProject, competitorReview, setCompetitorReview } from './level-competitors.mjs';
import { createArtReferenceFiles } from './art-reference-files.mjs';

// Kept as a public re-export for server and maintenance callers.
export { levelRecordPaths } from './level-store.mjs';

export function createLevelConsole({
  dataDirectory, nasMountPoint, nasIsMounted, isWithin, sendJson,
  artReferenceDirectory = path.join(nasMountPoint, 'GemCrew', '美术需求参考图'),
}) {
  const { levelsFile, historyFile, artRequestsFile, useData, saveLevels, backup } = createLevelStore(dataDirectory);
  const { imageRoot, serveImage, findLibraryImage, resolveArtRequestImage } = createLevelImages({ nasMountPoint, isWithin });
  const { getCompetitorCatalog, competitorSource, serveCompetitorData } = createLevelCompetitors({ nasMountPoint, sendJson });
  const artReferenceFiles = createArtReferenceFiles({ dataDirectory, artReferenceDirectory });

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
    const uploads = [];
    if (input.sourceType === 'nas') {
      image = { type: 'nas', path: await resolveArtRequestImage(input.imagePath) };
    } else if (input.sourceType === 'upload') {
      const upload = await artReferenceFiles.prepare(input.uploadId);
      uploads.push(upload);
      image = upload.image;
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
    await commitArtRequests(request, next, uploads);
    return next;
  }

  async function commitArtRequests(request, next, uploads) {
    const installation = await artReferenceFiles.install(request, uploads);
    try {
      await writeAtomic(artRequestsFile, JSON.stringify(next, null, 2) + '\n', () => assertActionActive(request));
    } catch (error) {
      await installation.rollback();
      throw error;
    } finally {
      await installation.close();
    }
  }

  async function saveArtRequestBatch(request, input) {
    const previous = await readArtRequests();
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(previous)) + '"') {
      throw httpError(409, '美术需求已在其他页面更新，请刷新后重试。');
    }
    const batchId = randomBytes(12).toString('hex');
    const createdAt = new Date().toISOString();
    const additions = [];
    const uploads = [];
    for (const [index, entry] of input.entries.entries()) {
      const imagePath = entry.imagePath?.trim() || '';
      let image = imagePath ? { type: 'nas', path: await resolveArtRequestImage(imagePath) } : null;
      if (entry.uploadId) {
        const upload = await artReferenceFiles.prepare(entry.uploadId);
        uploads.push(upload);
        image = upload.image;
      }
      additions.push({
        id: randomBytes(12).toString('hex'),
        image,
        description: entry.description?.trim() || '',
        modificationNote: input.note?.trim() || '',
        batchId,
        batchIndex: index + 1,
        batchTheme: input.theme?.trim() || '',
        createdAt,
      });
    }
    assertActionActive(request);
    await backup('before-art-request-batch');
    const next = [...previous, ...additions];
    await commitArtRequests(request, next, uploads);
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

    if (route === '/levels/api/art-requests/reference-upload' && method === 'POST') {
      const upload = await artReferenceFiles.receive(request);
      const result = await useData(() => artReferenceFiles.stage(request, upload));
      return sendJson(response, 201, result);
    }

    if (route === '/levels/api/art-requests/reference-upload' && method === 'DELETE') {
      await useData(() => artReferenceFiles.discard(request, url.searchParams.get('uploadId')));
      return sendJson(response, 200, { removed: true });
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
          !['nas', 'competitor', 'upload'].includes(input.sourceType) ||
          (input.sourceType === 'upload' && (typeof input.uploadId !== 'string' || !/^[a-f0-9]{24}$/.test(input.uploadId))) ||
          (input.fromCompare !== undefined && typeof input.fromCompare !== 'boolean') ||
          typeof input.description !== 'string' || Array.from(input.description).length > 2000) {
        throw httpError(400, '请填写有效的美术需求图片和描述。');
      }
      const items = await useData(() => saveArtRequest(request, input));
      response.setHeader('ETag', '"' + hash(JSON.stringify(items)) + '"');
      return sendJson(response, 201, items);
    }

    if (route === '/levels/api/art-requests/batch' && method === 'POST') {
      let input;
      try { input = JSON.parse(await readBody(request, 512 * 1024)); }
      catch (error) { if (error.status) throw error; throw httpError(400, '批量美术需求参数无效。'); }
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          !Number.isInteger(input.count) || input.count < 1 || input.count > 12 ||
          !Array.isArray(input.entries) || input.entries.length !== input.count) {
        throw httpError(400, '新增关卡数量请填写 1～12 的整数，并填写对应数量的需求。');
      }
      if ((input.theme !== undefined && (typeof input.theme !== 'string' || Array.from(input.theme).length > 200)) ||
          (input.note !== undefined && (typeof input.note !== 'string' || Array.from(input.note).length > 2000)) ||
          input.entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry) ||
            (entry.description !== undefined && (typeof entry.description !== 'string' || Array.from(entry.description).length > 2000)) ||
            (entry.imagePath !== undefined && (typeof entry.imagePath !== 'string' || entry.imagePath.length > 4000)) ||
            (entry.uploadId !== undefined && (typeof entry.uploadId !== 'string' || !/^[a-f0-9]{24}$/.test(entry.uploadId))) ||
            (entry.uploadId && entry.imagePath?.trim()))) {
        throw httpError(400, '大主题最多 200 字，关卡描述和美术需求备注最多 2000 字，参考图路径最多 4000 字符。');
      }
      const items = await useData(() => saveArtRequestBatch(request, input));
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
    if (route === '/levels/api/art-requests/reference') return artReferenceFiles.serve(response, url.searchParams.get('name'));
    if (route === '/levels/api/competitor-data' ||
        route === '/levels/api/competitor-data/summary' ||
        route === '/levels/api/competitor-data/previews') {
      return await serveCompetitorData(response, url);
    }

    throw httpError(404, '找不到关卡接口。');
  };
}
