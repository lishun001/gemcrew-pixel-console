export const mechanisms = Object.freeze(['盒子问号贴纸','问号方块（棋盘）','钥匙和锁','饼干覆盖','木板覆盖+锤子','大型目标','管道','方块喷射','冰冻盒子','盒子开关','交换盒子','钳夹','诅咒盒子','合并器','蜘蛛','绑定','自动盒子','合并盒子']);
export const guideProps = Object.freeze(['加槽','弹簧','炸弹','磁铁']);
export const guideTypes = Object.freeze([...mechanisms, ...guideProps]);

// Read-only audit of the complete saved sequence or the current editing draft.
export function checkGuideInversions(levels) {
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) {
    throw new Error('关卡数据格式异常，无法检查引导倒挂。');
  }
  const entries = new Map();
  for (const [key, value] of Object.entries(levels)) {
    const id = Number(key);
    if (!/^\d+$/.test(key) || !Number.isInteger(id) || id < 1 || id > 1500 || entries.has(id)) {
      throw new Error('关卡序号无效或重复，无法检查引导倒挂。');
    }
    entries.set(id, value);
  }
  const records = [], issues = [], unresolved = [], limitations = [];
  const firstGuide = new Map(), firstCandidate = new Map();
  let unknownCandidate = Infinity;
  // Pass one builds the earliest introduction and unresolved candidate indexes.
  for (let id = 1; id <= 1500; id++) {
    let entry = entries.get(id);
    if (entry == null || entry === '') continue;
    if (typeof entry === 'string') entry = { path: entry };
    if (typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`第 ${id} 关数据格式异常，无法完成检查。`);
    }
    const value = entry.mechanism;
    const raw = value == null || value === '' ? [] : typeof value === 'string' ? [value] : value;
    if (!Array.isArray(raw) || raw.some(name => typeof name !== 'string' || !name.trim()) ||
        (entry.path != null && typeof entry.path !== 'string') ||
        (entry.guideNote != null && typeof entry.guideNote !== 'string')) {
      throw new Error(`第 ${id} 关机制或引导信息格式异常，无法完成检查。`);
    }
    const mechanisms = [...new Set(raw.map(name => name.trim()))];
    if (!entry.path?.trim()) {
      if (mechanisms.length || entry.guide === '是') issues.push(`第 ${id} 关无图片，但含机制或引导信息，请确认记录。`);
      continue;
    }
    const guide = entry.guide ?? '', note = entry.guideNote?.trim() ?? '';
    if (!mechanisms.length) issues.push(`第 ${id} 关未填写机制，无法确认是否提前使用机制。`);
    if (!['是', '否', ''].includes(guide)) issues.push(`第 ${id} 关引导标记无效，请确认。`);
    records.push({ id, actualId: entry.actualLevelId ?? '', mechanisms });
    if (guide === '是' && (guideTypes.includes(note) || mechanisms.includes(note))) {
      if (!firstGuide.has(note)) firstGuide.set(note, id);
      if (guideProps.includes(note)) limitations.push(`第 ${id} 关已明确为“${note}”道具引导；当前未记录各关使用的道具，无法检查该道具是否提前使用。`);
    } else if (guide !== '否') {
      unresolved.push(`第 ${id} 关${guide === '是' ? '引导机制不明确' : '未明确是否为引导关'}${mechanisms.length ? `（${mechanisms.join('、')}）` : '（机制未填写）'}。`);
      if (mechanisms.length) {
        for (const name of mechanisms) if (!firstCandidate.has(name)) firstCandidate.set(name, id);
      } else {
        unknownCandidate = Math.min(unknownCandidate, id);
      }
    }
  }
  const inversions = [], pending = [];
  // Pass two compares each mechanism usage with its first known introduction.
  for (const record of records) {
    for (const mechanism of record.mechanisms) {
      const guideId = firstGuide.get(mechanism);
      const candidate = Math.min(firstCandidate.get(mechanism) ?? Infinity, unknownCandidate);
      const row = { id: record.id, actualId: record.actualId, mechanism, guideId };
      if (guideId == null) {
        pending.push({ ...row, reason: Number.isFinite(candidate) || issues.length ? '引导待确认' : '未配置引导关' });
      } else if (record.id < guideId) {
        if (candidate < guideId || issues.length) {
          pending.push({ ...row, reason: '可能倒挂，需确认引导信息' });
        } else {
          inversions.push(row);
        }
      }
    }
  }
  if (!records.length) issues.push('暂无已配置图片的关卡，无法检查引导倒挂。');
  return { inversions, pending, issues, unresolved, limitations, checkedLevels: records.length };
}
