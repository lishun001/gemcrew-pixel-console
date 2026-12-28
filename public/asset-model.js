// File-name fields and filtering for the asset library. Records remain the
// original objects so usage/feedback updates are visible in cached result rows.
const fieldNames = [
  '素材类型', '图案模式', '有效格数', '网格宽度', '网格高度',
  '颜色数', '制作人', '日期序号', '导出标记',
];

export const feedbackLabels = { unusable: '不可使用', revision: '修改反馈' };
export const markLabels = { used: '已使用', ...feedbackLabels };

export function fieldName(index) {
  return fieldNames[index] ?? '附加段 ' + (index + 1);
}

export function fieldLabel(value) {
  if (value === null) return '缺少此字段';
  return value === '' ? '空字段' : value;
}

export function assetHasMark(asset, type) {
  return type === 'used' ? Boolean(asset.used) : asset.feedback?.[type] !== undefined;
}

export function collectFieldValues(images) {
  const values = [];
  let shortest = Infinity;
  for (const asset of images) {
    shortest = Math.min(shortest, asset.fields.length);
    asset.fields.forEach((value, index) => (values[index] ??= new Set()).add(value));
  }
  return { values, shortest };
}

// Keep only the current directory and last query. Pagination reuses the result
// instead of rechecking every file name; a new scan releases the old index.
export function createAssetQuery() {
  let source, indexed = [], cachedKey, cachedRows;
  return {
    invalidate() { cachedKey = cachedRows = undefined; },
    select(images, query, fields, marks) {
      if (source !== images) {
        source = images;
        indexed = images.map(asset => ({ asset, name: asset.name.toLowerCase() }));
        cachedKey = undefined;
        cachedRows = undefined;
      }
      if (!query && !fields.length && !marks.length) return images;
      const key = JSON.stringify([query, fields, marks]);
      if (key !== cachedKey) {
        cachedRows = indexed.filter(({ asset, name }) =>
          name.includes(query) &&
          fields.every(([index, value]) => (asset.fields[index] ?? null) === value) &&
          marks.every(([type, marked]) => assetHasMark(asset, type) === marked)
        ).map(({ asset }) => asset);
        cachedKey = key;
      }
      return cachedRows;
    },
  };
}
