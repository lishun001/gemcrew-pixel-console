const pendingRenders = new WeakMap();
const cardsPerFrame = 48;
const frameBudgetMs = 8;

// Boolean options preserve the original API. New callers can explicitly retain
// the old grid height while batches fill it, preventing the viewport from being
// clamped to the first batch during a filter change far down a long list.
export function renderCards(grid, rows, makeCard, options = false) {
  const legacyOptions = typeof options === 'boolean';
  const settings = legacyOptions ? { progressive: options, initial: true } : options;
  const navigation = performance.getEntriesByType('navigation')[0];
  const restoringPage = settings.initial && ['reload', 'back_forward'].includes(navigation?.type);
  const inBatches = settings.progressive && (legacyOptions ? navigation?.type === 'navigate' : !restoringPage);
  const previous = pendingRenders.get(grid);
  if (previous) cancelAnimationFrame(previous.frame);
  const originalMinHeight = previous ? previous.originalMinHeight : grid.style.minHeight;
  const originalAlignContent = previous ? previous.originalAlignContent : grid.style.alignContent;
  const retainedHeight = settings.preserveScroll ? grid.getBoundingClientRect().height : 0;
  grid.style.minHeight = retainedHeight ? `${retainedHeight}px` : originalMinHeight;
  // Extra height keeps the scroll range; it must not stretch incomplete rows.
  grid.style.alignContent = retainedHeight ? 'start' : originalAlignContent;
  grid.replaceChildren();
  const task = { frame: null, originalMinHeight, originalAlignContent };
  pendingRenders.set(grid, task);
  let rendered = 0;

  function finish() {
    if (pendingRenders.get(grid) !== task) return;
    grid.style.minHeight = originalMinHeight;
    grid.style.alignContent = originalAlignContent;
    pendingRenders.delete(grid);
  }

  function appendCards() {
    if (pendingRenders.get(grid) !== task) return;
    const started = performance.now();
    const end = inBatches ? Math.min(rendered + cardsPerFrame, rows.length) : rows.length;
    const fragment = document.createDocumentFragment();
    try {
      while (rendered < end) {
        const card = makeCard(rows[rendered++]);
        if (card) fragment.append(card);
        if (inBatches && performance.now() - started >= frameBudgetMs) break;
      }
      grid.append(fragment);
      if (rendered < rows.length) task.frame = requestAnimationFrame(appendCards);
      else finish();
    } catch (error) {
      finish();
      throw error;
    }
  }

  appendCards();
  return () => {
    if (pendingRenders.get(grid) !== task) return;
    cancelAnimationFrame(task.frame);
    finish();
  };
}
