// Keep record interpretation in one place. Older records can be image-path
// strings; newer records carry the same path together with editable fields.
const metadataCache = new Map();
const metadataCacheLimit = 2048;

export function pathOf(entry) {
  return typeof entry === 'string' ? entry : (entry && typeof entry.path === 'string' ? entry.path : '');
}

export function hasLevelInfo(entry) {
  return entry !== null && typeof entry === 'object' && /^\d+$/.test(String(entry.actualLevelId ?? '').trim());
}

export function matchesUaFilter(entry, filter) {
  if (!filter) return true;
  if (!pathOf(entry)) return false;
  if (filter === 'pending') return hasLevelInfo(entry) && entry?.uaProduced !== true;
  return entry?.uaProduced === true && entry.uaProducer === filter;
}

export function meta(path) {
  if (metadataCache.has(path)) return metadataCache.get(path);
  const name = path.split('/').pop() || '';
  const parts = name.replace(/\.[^.]+$/, '').split('_');
  const value = Object.freeze({
    name,
    cells: /^\d+$/.test(parts[2] || '') && parts[0] === 'pattern' ? parts[2] : '',
    width: /^\d+$/.test(parts[3] || '') && parts[0] === 'pattern' ? parts[3] : '',
    height: /^\d+$/.test(parts[4] || '') && parts[0] === 'pattern' ? parts[4] : '',
    mode: parts[0] === 'pattern' && ['shape', 'full'].includes(parts[1]) ? parts[1] : '',
    color: parts[0] === 'pattern' && /^\d+$/.test(parts[5] || '') ? parts[5] : '',
  });
  if (metadataCache.size >= metadataCacheLimit) metadataCache.delete(metadataCache.keys().next().value);
  metadataCache.set(path, value);
  return value;
}

export function mechanismsOf(entry) {
  const value = entry?.mechanism;
  const names = Array.isArray(value) ? value : [value];
  return names.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim());
}

export function summarizeLevels(levels) {
  let configured = 0, planned = 0;
  const colors = new Set(), mechanisms = new Set();
  for (const entry of Object.values(levels)) {
    const path = pathOf(entry);
    if (path) {
      configured++;
      if (hasLevelInfo(entry)) planned++;
    }
    const color = meta(path).color;
    if (color) colors.add(color);
    for (const name of mechanismsOf(entry)) mechanisms.add(name);
  }
  return { configured, planned, colors: [...colors].sort((a, b) => Number(a) - Number(b)), mechanisms: [...mechanisms] };
}

export function selectLevelRows(levels, {
  editing = false, draft = [], range = null, search = '', color = '', mode = '',
  planning = '', difficulty = '', levelType = '', uaFilter = '', selectedMechanisms = [],
} = {}) {
  const tagFilter = ['normal', 'hard', 'super hard'].includes(levelType) ? levelType : '';
  const requiredMechanisms = [...selectedMechanisms];
  const rows = [];
  for (let i = 1; i <= 1500; i++) {
    if (range && (i < range.start || i > range.end)) continue;
    const entry = editing ? draft[i - 1] : (levels[i] || '');
    const path = pathOf(entry), m = meta(path);
    if (!matchesUaFilter(entry, uaFilter)) continue;
    const hasActualId = String(entry?.actualLevelId ?? '').trim() !== '';
    if ((levelType === 'guide' && entry?.guide !== '是') ||
        (levelType === 'pending' && (!path || hasActualId || entry?.compareReview?.status === 'revision')) ||
        (levelType === 'configured' && (!path || hasActualId))) continue;
    if (tagFilter && (!path || entry?.levelTag !== tagFilter)) continue;
    if (search && i !== Number(search) && !String(entry?.actualLevelId ?? '').includes(search)) continue;
    if ((color && m.color !== color) || (mode && m.mode !== mode) ||
        (planning && (!path || (planning === 'done') !== hasLevelInfo(entry)))) continue;
    if (difficulty && (!path || entry?.actualDifficulty !== difficulty)) continue;
    if (requiredMechanisms.length) {
      const available = mechanismsOf(entry);
      if (!requiredMechanisms.every(name => available.includes(name))) continue;
    }
    rows.push({ i, entry, path, m });
  }
  return rows;
}

export function normalizedActualId(value) {
  return String(value ?? '').trim().replace(/^0+(?=\d)/, '');
}

export function actualIdConflict(data, id, value) {
  const normalized = normalizedActualId(value);
  const used = new Set(), conflicts = [];
  for (const [key, entry] of Object.entries(data)) {
    if (String(key) === String(id)) continue;
    const actualId = String(entry?.actualLevelId ?? '').trim();
    if (!/^\d+$/.test(actualId)) continue;
    const number = normalizedActualId(actualId);
    used.add(number);
    if (number === normalized) conflicts.push(key);
  }
  let available = 1;
  while (used.has(String(available))) available++;
  conflicts.sort((a, b) => Number(a) - Number(b));
  return { conflicts, available: String(available) };
}
