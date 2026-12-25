import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { createCompetitorCatalog } from './competitor-catalog.mjs';
import { httpError } from './http.mjs';
import { streamFile } from './level-images.mjs';

const catalogPaths = {
  foodhunt: path.join('GemCrew', 'foodhunt', 'competitor-data.json'),
  colonyflow: path.join('GemCrew', 'colonyflow', 'colonyflow.html'),
};

export function competitorProject(value = 'foodhunt') {
  if (!Object.hasOwn(catalogPaths, value)) throw httpError(400, '竞品项目无效。');
  return value;
}
export function competitorReview(entry, project) {
  return competitorProject(project) === 'foodhunt' ? entry.compareReview : entry.competitorReviews?.colonyflow;
}
export function setCompetitorReview(entry, project, review) {
  if (competitorProject(project) === 'foodhunt') entry.compareReview = review;
  else entry.competitorReviews = { ...entry.competitorReviews, colonyflow: review };
}

export function createLevelCompetitors({ nasMountPoint, sendJson }) {
  const getCompetitorCatalog = createCompetitorCatalog();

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

  return { getCompetitorCatalog, competitorSource, serveCompetitorData };
}
