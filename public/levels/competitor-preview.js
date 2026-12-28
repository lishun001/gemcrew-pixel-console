// Read-only competitor data. Background previews do not join a user's save
// action, and cached pixels never cross project or catalog revisions.
export const competitorNames = { foodhunt: 'Food Hunt', colonyflow: 'Colony Flow' };

export function createCompetitorPreviewClient({
  request = globalThis.fetch.bind(globalThis),
  timeoutMs = 5000,
  maxEntries = 160,
  maxPixels = 200000,
} = {}) {
  const summaries = new Map();
  const summaryLoads = new Map();
  const pixels = new Map();
  const previewLoads = new Map();
  let pixelCount = 0;

  async function readJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(url, { cache: 'no-store', signal: controller.signal });
      const data = await response.json();
      if (controller.signal.aborted) throw new Error('读取超时');
      if (!response.ok) throw new Error(data.error || '无法读取竞品数据，请刷新页面后重试。');
      return data;
    } catch (error) {
      if (controller.signal.aborted) throw new Error('竞品图片读取超时，请手动刷新重试。');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function dropPixels(predicate) {
    for (const [key, value] of pixels) {
      if (!predicate(key)) continue;
      pixelCount -= value.length;
      pixels.delete(key);
    }
  }

  function rememberPixels(key, value) {
    // Very large images can still be drawn, but are not retained in memory.
    if (value.length > maxPixels || maxEntries < 1) return;
    const previous = pixels.get(key);
    if (previous) pixelCount -= previous.length;
    pixels.delete(key);
    pixels.set(key, value);
    pixelCount += value.length;
    while (pixels.size > maxEntries || pixelCount > maxPixels) {
      const oldest = pixels.keys().next().value;
      pixelCount -= pixels.get(oldest).length;
      pixels.delete(oldest);
    }
  }

  async function getSummary(project = 'foodhunt', { refresh = false } = {}) {
    if (!Object.hasOwn(competitorNames, project)) throw new Error('竞品项目无效。');
    if (summaryLoads.has(project)) return summaryLoads.get(project);
    if (!refresh && summaries.has(project)) return summaries.get(project);
    const loading = readJson('/levels/api/competitor-data/summary?' + new URLSearchParams({ project }))
      .then(data => {
        if (!Array.isArray(data.levels) || !data.palette || !data.revision) throw new Error('竞品关卡摘要格式异常。');
        const summary = { ...data, project, byId: new Map(data.levels.map(level => [Number(level.id), level])) };
        summaries.set(project, summary);
        const prefix = project + ':';
        const current = prefix + summary.revision + ':';
        dropPixels(key => key.startsWith(prefix) && !key.startsWith(current));
        return summary;
      }).finally(() => {
        if (summaryLoads.get(project) === loading) summaryLoads.delete(project);
      });
    summaryLoads.set(project, loading);
    return loading;
  }

  async function getPixels(summary, ids) {
    const unique = [...new Set(ids.map(Number))];
    const prefix = summary.project + ':' + summary.revision + ':';
    const found = new Map();
    const waiting = new Map();
    const missing = [];
    for (const id of unique) {
      const key = prefix + id;
      if (pixels.has(key)) {
        const value = pixels.get(key);
        pixels.delete(key); pixels.set(key, value);
        found.set(id, value);
      } else if (previewLoads.has(key)) waiting.set(id, previewLoads.get(key));
      else missing.push(id);
    }
    for (let start = 0; start < missing.length; start += 64) {
      const batch = missing.slice(start, start + 64);
      const params = new URLSearchParams({ revision: summary.revision, project: summary.project });
      for (const id of batch) params.append('id', id);
      const loading = readJson('/levels/api/competitor-data/previews?' + params).then(data => {
        if (!Array.isArray(data)) throw new Error('竞品图片数据格式异常。');
        const result = new Map(data);
        // A completed old request must not refill a newer catalog's cache.
        if (summaries.get(summary.project)?.revision === summary.revision) {
          for (const id of batch) {
            const value = result.get(id);
            if (Array.isArray(value)) rememberPixels(prefix + id, value);
          }
        }
        return result;
      });
      for (const id of batch) {
        const key = prefix + id;
        const value = loading.then(result => result.get(id)).finally(() => {
          if (previewLoads.get(key) === value) previewLoads.delete(key);
        });
        previewLoads.set(key, value);
        waiting.set(id, value);
      }
    }
    await Promise.all([...waiting].map(async ([id, pending]) => {
      const value = await pending;
      if (Array.isArray(value)) found.set(id, value);
    }));
    return found;
  }

  return { getSummary, getPixels };
}

export const competitorPreviews = createCompetitorPreviewClient();

export function drawCompetitorCanvas(canvas, level, pixels, palette) {
  canvas.width = level.width;
  canvas.height = level.height;
  const context = canvas.getContext('2d');
  for (const [pixel, color] of pixels) {
    context.fillStyle = palette[color] || '#777';
    context.fillRect(pixel % level.width, level.height - 1 - Math.floor(pixel / level.width), 1, 1);
  }
}
