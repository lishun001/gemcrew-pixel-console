const pendingFrames = new WeakMap();
const cardsPerFrame = 48;

export function renderCards(grid, rows, makeCard, progressive = false) {
  const navigation = performance.getEntriesByType('navigation')[0];
  const inBatches = progressive && navigation?.type === 'navigate';
  cancelAnimationFrame(pendingFrames.get(grid));
  grid.replaceChildren();
  let rendered = 0;

  function appendCards() {
    const end = inBatches ? Math.min(rendered + cardsPerFrame, rows.length) : rows.length;
    const fragment = document.createDocumentFragment();
    for (; rendered < end; rendered++) fragment.append(makeCard(rows[rendered]));
    grid.append(fragment);
    if (rendered < rows.length) pendingFrames.set(grid, requestAnimationFrame(appendCards));
    else pendingFrames.delete(grid);
  }

  appendCards();
}
