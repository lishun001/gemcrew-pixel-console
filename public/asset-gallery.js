import { assetHasMark, collectFieldValues, createAssetQuery, fieldName, fieldLabel, markLabels } from './asset-model.js?v=structure1';

// Owns only filter/pagination UI; file loading and mutations stay in app.js.
export function createAssetGallery({ state, fieldChoices, markSelects, byId, element, icon, renderCard, openFolderDialog, pageSize = 48 }) {
  const filters = byId('filter-fields');
  const search = byId('search');
  const reset = byId('reset-filters');
  const grid = byId('asset-grid');
  const collator = new Intl.Collator('zh-CN', { numeric: true });
  const queryModel = createAssetQuery();
  let pendingRender;

  function filterRow(id, name) {
    const row = element('div', 'filter-field');
    const label = element('label', '', name);
    const select = element('select', 'filter-select');
    const wrap = element('div', 'select-wrap');
    label.htmlFor = select.id = id;
    wrap.append(select);
    row.append(label, wrap);
    return { row, select };
  }

  function setupMarkFilters() {
    const rows = Object.entries(markLabels).map(([type, label]) => {
      const { row, select } = filterRow('mark-' + type, label);
      select.append(new Option('全部', ''), new Option('已标记', 'marked'), new Option('未标记', 'unmarked'));
      select.addEventListener('change', () => {
        state.page = 0;
        renderGallery();
      });
      markSelects.set(type, select);
      return row;
    });
    byId('mark-filters').replaceChildren(...rows);
  }

  function clearMarkFilters() {
    for (const select of markSelects.values()) select.value = '';
  }

  function renderFields() {
    const { values, shortest } = collectFieldValues(state.images);
    const rows = values.map((options, index) => {
      const { row, select } = filterRow('field-' + (index + 1), fieldName(index));
      const orderedOptions = [...options].sort(collator.compare);
      if (shortest <= index) orderedOptions.push(null);
      if (fieldChoices.has(index) && !orderedOptions.includes(fieldChoices.get(index))) {
        orderedOptions.push(fieldChoices.get(index));
      }
      select.append(new Option('全部', ''));
      orderedOptions.forEach((value, optionIndex) => {
        select.append(new Option(fieldLabel(value), String(optionIndex)));
      });
      select.value = fieldChoices.has(index) ? String(orderedOptions.indexOf(fieldChoices.get(index))) : '';
      select.classList.toggle('is-active', select.value !== '');
      select.addEventListener('change', () => {
        if (select.value === '') fieldChoices.delete(index);
        else fieldChoices.set(index, orderedOptions[Number(select.value)]);
        select.classList.toggle('is-active', select.value !== '');
        state.page = 0;
        renderGallery();
      });
      return row;
    });
    for (const index of fieldChoices.keys()) {
      if (index >= values.length) fieldChoices.delete(index);
    }
    filters.replaceChildren(...rows);
  }

  function clearFilters() {
    fieldChoices.clear();
    clearMarkFilters();
    search.value = '';
    state.page = 0;
    for (const select of filters.querySelectorAll('select')) {
      select.value = '';
      select.classList.remove('is-active');
    }
    renderGallery();
  }

  function filterChip(name, value, select, clear) {
    const chip = element('button', 'filter-chip');
    chip.type = 'button';
    chip.append(element('span', '', name + ' · ' + value), icon('close'));
    chip.setAttribute('aria-label', '移除' + name + '筛选');
    chip.addEventListener('click', () => {
      clear?.();
      select.value = '';
      select.classList.remove('is-active');
      select.focus();
      state.page = 0;
      renderGallery();
    });
    return chip;
  }

  function renderActiveFilters(activeMarks) {
    const active = byId('active-filters');
    const marks = activeMarks.map(([type, marked]) =>
      filterChip(markLabels[type], marked ? '已标记' : '未标记', markSelects.get(type)));
    const fields = [...fieldChoices].sort(([a], [b]) => a - b).map(([index, value]) =>
      filterChip(fieldName(index), fieldLabel(value), byId('field-' + (index + 1)), () => fieldChoices.delete(index)));
    const chips = [...marks, ...fields];
    active.replaceChildren(...chips);
    active.hidden = chips.length === 0;
  }

  function setEmpty(title, message, actionText, action) {
    const empty = byId('empty-state');
    empty.hidden = !title;
    empty.replaceChildren();
    if (!title) return;
    empty.append(icon('image'), element('h3', '', title), element('p', '', message));
    if (action) {
      const button = element('button', 'button', actionText);
      button.type = 'button';
      button.addEventListener('click', () => action());
      empty.append(button);
    }
  }

  function renderGallery() {
    if (pendingRender !== undefined) {
      cancelAnimationFrame(pendingRender);
      pendingRender = undefined;
    }
    const activeMarks = [];
    for (const [type, select] of markSelects) {
      select.disabled = state.images.length === 0 || Boolean(type === 'used' ? state.usageProblem : state.feedbackProblem);
      if (select.disabled) select.value = '';
      select.classList.toggle('is-active', select.value !== '');
      if (select.value) activeMarks.push([type, select.value === 'marked']);
    }
    const query = search.value.trim().toLowerCase();
    const filtered = activeMarks.length > 0 || fieldChoices.size > 0 || query !== '';
    const activeFields = [...fieldChoices];
    const matches = queryModel.select(state.images, query, activeFields, activeMarks);

    renderActiveFilters(activeMarks);
    reset.disabled = !filtered;
    search.disabled = state.images.length === 0;
    byId('asset-count').textContent = !state.folder ? '—' : filtered ?
      matches.length + ' / ' + state.images.length + ' 张' : state.images.length + ' 张';

    const warning = byId('scan-warning');
    const scanProblem = state.folder && state.problem ? state.problem :
      state.skipped ? '有 ' + state.skipped + ' 个子目录无法读取。' : '';
    warning.textContent = [scanProblem, state.usageProblem, state.feedbackProblem].filter(Boolean).join(' ');
    warning.hidden = warning.textContent === '';

    const pages = Math.ceil(matches.length / pageSize);
    state.page = Math.min(state.page, Math.max(0, pages - 1));
    byId('pagination').hidden = pages < 2;
    byId('previous').disabled = state.page === 0;
    byId('next').disabled = state.page + 1 >= pages;
    byId('page-number').textContent = (state.page + 1) + ' / ' + pages;
    const visible = matches.slice(state.page * pageSize, (state.page + 1) * pageSize);
    grid.classList.toggle('many-assets', visible.length > 2);
    grid.replaceChildren(...visible.map(renderCard));

    if (visible.length) setEmpty();
    else if (state.loading) setEmpty('正在读取图片', '正在扫描所选目录。');
    else if (!state.folder) setEmpty('请选择素材目录', state.problem || '选择 NAS 已挂载到本机的文件夹。', '选择目录', openFolderDialog);
    else if (filtered) setEmpty('没有匹配的图片', '可以清除筛选条件后重新查找。', '清除筛选', clearFilters);
    else setEmpty('目录中没有图片', '可以选择其他目录，或调整子目录读取范围。', '切换目录', openFolderDialog);
  }

  function scheduleRender() {
    if (pendingRender !== undefined) return;
    pendingRender = requestAnimationFrame(() => {
      pendingRender = undefined;
      renderGallery();
    });
  }

  return { setupMarkFilters, renderFields, clearMarkFilters, clearFilters, renderGallery, scheduleRender, invalidate: () => queryModel.invalidate() };
}
