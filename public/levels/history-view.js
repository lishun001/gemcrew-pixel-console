// Keep the closed history list light. Full records remain available to the
// copy/export action; formatting a record is only needed when it is opened.
export function renderHistory(target, records, actionNames) {
  const fragment = document.createDocumentFragment();
  for (const record of records) {
    const item = document.createElement('details');
    item.className = 'history-item';
    const summary = document.createElement('summary');
    summary.textContent = `${record.time} · IP ${record.ip} · ${actionNames[record.action] || record.action} · ${record.changes.length} 个位置`;
    item.append(summary);
    let detailsCreated = false;
    item.ontoggle = () => {
      if (!item.open || detailsCreated) return;
      const pre = document.createElement('pre');
      pre.textContent = JSON.stringify(record, null, 2);
      item.append(pre);
      detailsCreated = true;
    };
    fragment.append(item);
  }
  target.replaceChildren(fragment);
}
