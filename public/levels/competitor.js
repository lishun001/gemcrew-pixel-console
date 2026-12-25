import { guardedFetch as fetch } from '../network-guard.js?v=network1';
import { renderCards } from './render-cards.js';

const $=id=>document.getElementById(id);let catalog=[],palette={},observer,ownLevels={},comparison=false,showDetails=false,editing=false,editRevision=null,editDraft=[],dragIndex=null,addId=null,unlockClicks=0,unlockTimer=null;
let catalogRevision;
let project = 'foodhunt', projectRequest = 0, projectLoading = false;
let levelRange = null, rangeBounds = null;
const projectNames = { foodhunt: 'Food Hunt', colonyflow: 'Colony Flow' };
let previewPixels = new Map();
let previewLoads = new Map();
const previewsPerRequest = 64;
let artRequestKeys = new Set(), artRequestsReady = false, artRequestReadVersion = 0;
const importingArt = new Set();

function rememberArtRequests(items) {
  artRequestReadVersion++;
  artRequestKeys = new Set(items.filter(item => !item.deletedAt && item.image?.type === 'competitor')
    .map(item => `${item.image.project ?? 'foodhunt'}:${Number(item.image.levelId)}`));
  artRequestsReady = true;
}
function updateArtButtons() {
  for (const button of $('competitor-grid').querySelectorAll('.compare-art-request')) {
    const key = button.dataset.artKey, added = artRequestKeys.has(key), busy = importingArt.has(key);
    button.textContent = added ? '已制作' : busy ? '正在加入…' : '加入美术需求';
    button.setAttribute('aria-label', `${button.dataset.artLabel}：${button.textContent}`);
    button.disabled = editing || !artRequestsReady || added || busy;
    button.title = added ? '此竞品图片已加入美术需求' : !artRequestsReady ? '正在读取美术需求，请稍候或刷新重试' : '将此竞品图片加入美术需求';
  }
}
async function refreshArtRequests() {
  const version = artRequestReadVersion;
  const response = await fetch('/levels/api/art-requests', { cache: 'no-store' });
  const data = await response.json();
  if (!response.ok || !Array.isArray(data)) throw new Error(data.error || '无法读取美术需求，请刷新页面后重试。');
  if (version === artRequestReadVersion) rememberArtRequests(data);
  updateArtButtons();
}
function artRequestButton(levelId) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'secondary compare-art-request';
  const selectedProject = project, revision = catalogRevision, key = `${selectedProject}:${levelId}`;
  button.dataset.artKey = key;
  button.dataset.artLabel = `${projectNames[selectedProject]} 第 ${levelId} 关`;
  const added = artRequestKeys.has(key);
  button.textContent = added ? '已制作' : importingArt.has(key) ? '正在加入…' : '加入美术需求';
  button.setAttribute('aria-label', `${button.dataset.artLabel}：${button.textContent}`);
  button.disabled = editing || !artRequestsReady || added || importingArt.has(key);
  if (added) button.title = '此竞品图片已加入美术需求';
  button.onclick = async () => {
    if (editing || importingArt.has(key) || artRequestKeys.has(key)) return;
    importingArt.add(key); updateArtButtons();
    try {
      const current = await fetch('/levels/api/art-requests', { cache: 'no-store' });
      const items = await current.json();
      if (!current.ok || !Array.isArray(items)) throw new Error(items.error || '无法读取美术需求。');
      rememberArtRequests(items);
      if (artRequestKeys.has(key)) return;
      const response = await fetch('/levels/api/art-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': current.headers.get('ETag') || '' },
        body: JSON.stringify({ sourceType: 'competitor', project: selectedProject, competitorLevelId: levelId,
          competitorRevision: revision, description: '', fromCompare: true }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) await refreshArtRequests();
        if (artRequestKeys.has(key)) return;
        throw new Error(data.error || '加入美术需求失败。');
      }
      rememberArtRequests(data);
    } catch (error) { alert(error.message || '加入失败，请检查服务连接后重试。'); }
    finally { importingArt.delete(key); updateArtButtons(); }
  };
  return button;
}

function clearLevelRange() {
  levelRange = null;
  $('competitor-range-form').reset();
  $('competitor-range-status').textContent = '';
  $('competitor-range-clear').hidden = true;
}
function setLevelRangeOpen(open) {
  $('competitor-range-form').hidden = !open;
  $('competitor-range-toggle').setAttribute('aria-expanded', String(open));
  $('competitor-range-toggle').setAttribute('aria-pressed', String(open));
  $('competitor-range-toggle').closest('.gallery').classList.toggle('range-open', open);
  if (open) $('competitor-range-start').focus({ preventScroll: true });
  else clearLevelRange();
}
$('competitor-range-toggle').onclick = () => {
  if (editing || projectLoading || !rangeBounds) return;
  const open = $('competitor-range-form').hidden, hadRange = !!levelRange;
  setLevelRangeOpen(open);
  if (!open && hadRange) render({ progressive: true });
};
$('competitor-range-form').onsubmit = event => {
  event.preventDefault();
  if (editing || projectLoading || !rangeBounds) return;
  const first = $('competitor-range-start').value.trim(), last = $('competitor-range-end').value.trim();
  const start = Number(first), end = Number(last);
  if (!/^\d+$/.test(first) || !/^\d+$/.test(last) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < rangeBounds.min || end > rangeBounds.max || start > end) {
    alert(`请输入 ${rangeBounds.min}～${rangeBounds.max} 的整数关卡序号，起始关不能大于截止关。`);
    return;
  }
  levelRange = { start, end };
  $('competitor-range-status').textContent = `当前选区：第 ${start}～${end} 关（包含首尾）`;
  $('competitor-range-clear').hidden = false;
  render({ progressive: true });
};
$('competitor-range-clear').onclick = () => { clearLevelRange(); render({ progressive: true }); };

function reviewOf(entry) { return project === 'foodhunt' ? entry?.compareReview : entry?.competitorReviews?.colonyflow; }
function setReview(entry, review) {
  if (project === 'foodhunt') { if (review) entry.compareReview = review; else delete entry.compareReview; }
  else {
    entry.competitorReviews = { ...entry.competitorReviews };
    if (review) entry.competitorReviews.colonyflow = review; else delete entry.competitorReviews.colonyflow;
    if (!Object.keys(entry.competitorReviews).length) delete entry.competitorReviews;
  }
}

const backToTop = $('back-to-top');
function updateBackToTop() {
  backToTop.hidden = window.scrollY < 400;
}
window.addEventListener('scroll', updateBackToTop, { passive: true });
window.addEventListener('pageshow', updateBackToTop);
backToTop.onclick = () => window.scrollTo({ top: 0, behavior: 'instant' });
updateBackToTop();

async function requestPreviewBatch(ids, context) {
  try {
    const params = new URLSearchParams({ revision: context.revision, project: context.project });
    for (const id of ids) params.append('id', id);
    const response = await fetch('/levels/api/competitor-data/previews?' + params);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '无法加载竞品图片，请刷新页面。');
    for (const [id, pixels] of result) context.pixels.set(id, pixels);
  } finally {
    for (const id of ids) context.loads.delete(id);
  }
}

async function loadVisiblePreviews(canvases) {
  const context = { revision: catalogRevision, project, pixels: previewPixels, loads: previewLoads, palette };
  const missing = [];
  const existing = new Set();
  const visible = canvases.map(canvas => ({ canvas, level: catalog[Number(canvas.dataset.index)] }));
  for (const id of new Set(visible.map(({ level }) => Number(level.id)))) {
    if (context.pixels.has(id)) continue;
    if (context.loads.has(id)) existing.add(context.loads.get(id));
    else missing.push(id);
  }
  for (let index = 0; index < missing.length; index += previewsPerRequest) {
    const batch = missing.slice(index, index + previewsPerRequest);
    const request = requestPreviewBatch(batch, context);
    for (const id of batch) context.loads.set(id, request);
    existing.add(request);
  }
  await Promise.all(existing);

  for (const { canvas, level } of visible) {
    if (!canvas.isConnected) continue;
    canvas.width = level.width;
    canvas.height = level.height;
    const context2d = canvas.getContext('2d');
    for (const [pixel, color] of context.pixels.get(Number(level.id))) {
      context2d.fillStyle = context.palette[color] || '#777';
      context2d.fillRect(pixel % level.width, level.height - 1 - Math.floor(pixel / level.width), 1, 1);
    }
  }
}

async function loadProject() {
  const request = ++projectRequest;
  project = $('competitor-project').value;
  projectLoading = true;
  setLevelRangeOpen(false); rangeBounds = null;
  $('competitor-range-help').textContent = '正在读取当前项目的关卡范围…';
  observer?.disconnect(); observer = null;
  catalog = []; palette = {}; catalogRevision = null;
  previewPixels = new Map(); previewLoads = new Map();
  renderCards($('competitor-grid'), [], () => null);
  $('competitor-preview-error').hidden = true;
  $('competitor-empty').hidden = true;
  $('competitor-count').textContent = '加载中';
  $('competitor-subtitle').textContent = `${projectNames[project]} 关卡图鉴`;
  $('competitor-edit').hidden = true; unlockClicks = 0; clearTimeout(unlockTimer);
  $('competitor-colors').replaceChildren(new Option('全部颜色数', ''));
  $('competitor-mode').value = ''; $('compare-status').value = '';
  const controls = ['competitor-colors', 'competitor-mode', 'compare-status', 'reset-competitor', 'compare-mode', 'competitor-edit', 'competitor-range-toggle'];
  for (const id of controls) $(id).disabled = true;
  try {
    const response = await fetch('/levels/api/competitor-data/summary?' + new URLSearchParams({ project }), { cache: 'no-store' });
    const data = await response.json();
    if (request !== projectRequest) return;
    if (!response.ok) throw new Error(data.error || '无法读取竞品数据。');
    if (!Array.isArray(data.levels) || !data.palette || !data.revision) throw new Error('竞品关卡摘要格式异常。');
    catalog = data.levels; palette = data.palette; catalogRevision = data.revision;
    if (catalog.length) {
      rangeBounds = catalog.reduce((bounds, level) => ({ min: Math.min(bounds.min, level.id), max: Math.max(bounds.max, level.id) }), { min: Infinity, max: -Infinity });
      $('competitor-range-help').textContent = `${projectNames[project]}：第 ${rangeBounds.min}～${rangeBounds.max} 关，包含首尾；与左侧筛选共同生效。`;
    }
    for (const n of [...new Set(catalog.map(level => level.colors))].sort((a, b) => a - b)) $('competitor-colors').add(new Option(`${n} 色`, n));
    $('competitor-empty').textContent = '没有符合条件的关卡。';
    render({ progressive: true });
    refreshArtRequests().catch(error => {
      if (request !== projectRequest) return;
      $('competitor-preview-error').textContent = error.message;
      $('competitor-preview-error').hidden = false;
    });
  } catch (error) {
    if (request !== projectRequest) return;
    $('competitor-count').textContent = '加载失败';
    $('competitor-empty').hidden = false;
    $('competitor-empty').textContent = error.message || '无法读取竞品数据，请检查 NAS 连接后重试。';
  } finally {
    if (request === projectRequest) {
      projectLoading = false;
      for (const id of controls) $(id).disabled = !catalog.length;
    }
  }
}
$('competitor-project').onchange = () => { if (!editing) { window.scrollTo({ top: 0, behavior: 'instant' }); loadProject(); } };

function render({ progressive = false } = {}) {
  observer?.disconnect();
  const error = $('competitor-preview-error');
  error.hidden = true;
  const currentObserver = new IntersectionObserver(entries => {
    const canvases = [];
    for (const entry of entries) {
      if (entry.isIntersecting) {
        currentObserver.unobserve(entry.target);
        canvases.push(entry.target);
      }
    }
    if (!canvases.length) return;
    loadVisiblePreviews(canvases).catch(reason => {
      if (observer !== currentObserver) return;
      error.textContent = reason.message || '无法加载竞品图片，请刷新页面。';
      error.hidden = false;
    });
  }, { rootMargin: '350px' });
  observer = currentObserver;
  const colors = $('competitor-colors').value;
  const mode = $('competitor-mode').value;
  const status = comparison ? $('compare-status').value : '';
  $('compare-status-filter').hidden = !comparison;
  const rows = [];
  catalog.forEach((level, index) => {
    if (levelRange && (level.id < levelRange.start || level.id > levelRange.end)) return;
    const levelMode = level.active === level.width * level.height ? 'full' : 'shape';
    const entry = editing ? editDraft[level.id - 1] : ownLevels[level.id];
    const reviewStatus = reviewOf(entry)?.status;
    const imageStatus = ['confirmed', 'revision', 'modified'].includes(reviewStatus) ? reviewStatus : 'pending';
    if (status && status !== imageStatus) return;
    if ((!colors || Number(colors) === level.colors) && (!mode || mode === levelMode)) {
      rows.push({ level, index });
    }
  });
  renderCards($('competitor-grid'), rows, ({ level, index }) => {
    let card=document.createElement('article');card.className='card';let wrap=document.createElement('div');wrap.className='image-wrap';let canvas=document.createElement('canvas');canvas.dataset.index=index;canvas.setAttribute('aria-label',`第 ${level.id} 关图片`);canvas.className='competitor-canvas';wrap.append(canvas);let body=document.createElement('div');body.className='card-body';let title=document.createElement('div');title.className='card-title';let name=document.createElement('div');name.textContent=`第 ${level.id} 关`;let info=document.createElement('button');info.className='info-button';info.textContent='ⓘ';info.setAttribute('aria-label',`查看第 ${level.id} 关信息`);info.onclick=()=>{$('competitor-title').textContent=`第 ${level.id} 关信息`;$('competitor-cells').textContent=level.active;$('competitor-size').textContent=`${level.width} × ${level.height}`;$('competitor-color').textContent=`${level.colors} 色`;$('competitor-info').showModal();};name.append(info);title.append(name);let details=document.createElement('div');details.className='card-details';details.textContent=`${level.active} 格　${level.colors} 色`;body.append(title,details);card.append(wrap,body);if(comparison){const pair=document.createElement('section');pair.className='compare-pair';const heading=document.createElement('div');heading.className='compare-heading';const headingText=document.createElement('span');headingText.textContent=`第 ${level.id} 关`;const displayed=editing ? editDraft[level.id-1] : ownLevels[level.id];const review=reviewOf(displayed);const reviewButton=document.createElement('button');reviewButton.type='button';reviewButton.className='compare-review-button '+(review?.status||'unselected');reviewButton.textContent=review?.status==='confirmed'?'✓':review?.status==='revision'?'✎':review?.status==='modified'?'改':'?';reviewButton.setAttribute('aria-label',`第 ${level.id} 关确认状态：${review?.status==='confirmed'?'已确认':review?.status==='revision'?'待修改':review?.status==='modified'?'已修改':'待定'}`);reviewButton.title=reviewButton.getAttribute('aria-label');reviewButton.disabled=editing||level.id>1500;if(level.id>1500)reviewButton.title='GemCrew 仅支持第 1～1500 关，当前只展示竞品图片';reviewButton.onclick=()=>openCompareReview(level.id);const reviewGroup=document.createElement('div');reviewGroup.className='compare-review-group';if(review?.status==='revision' && review.note){const note=document.createElement('span');note.className='compare-review-note';note.textContent=review.note;note.title=review.note;reviewGroup.append(note);}reviewGroup.append(artRequestButton(level.id),reviewButton);heading.append(headingText,reviewGroup);pair.append(heading);const columns=document.createElement('div');columns.className='compare-columns';const own=document.createElement('div');own.className='compare-side';const ownLabel=document.createElement('div');ownLabel.className='compare-label';ownLabel.textContent='GEMCREW';const ownWrap=document.createElement('div');ownWrap.className='image-wrap';const entry=displayed,path=typeof entry==='string'?entry:entry?.path;if(path){const img=document.createElement('img');img.loading='lazy';img.alt=`GemCrew 第 ${level.id} 关`;img.src='/levels/api/image?path='+encodeURIComponent(path);img.onerror=()=>{img.remove();const msg=document.createElement('span');msg.className='placeholder';msg.textContent='图片无法读取';ownWrap.append(msg);};ownWrap.append(img);}else{const msg=document.createElement('span');msg.className='placeholder';msg.textContent='暂未配置图片';ownWrap.append(msg);}if(editing && level.id<=1500){ownWrap.classList.add('compare-edit-target');ownWrap.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='move';};ownWrap.ondrop=e=>{e.preventDefault();if(dragIndex===null||dragIndex===level.id-1)return;const moved=editDraft.splice(dragIndex,1)[0];editDraft.splice(level.id-1,0,moved);dragIndex=null;const y=window.scrollY;render();window.scrollTo(0,y);};if(path){ownWrap.draggable=true;ownWrap.ondragstart=e=>{dragIndex=level.id-1;e.dataTransfer.setData('text/plain',String(dragIndex));e.dataTransfer.effectAllowed='move';};ownWrap.ondragend=()=>{dragIndex=null;};}}if(!path && level.id>=1 && level.id<=1500){ownWrap.classList.add('empty-entry');ownWrap.setAttribute('role','button');ownWrap.tabIndex=0;ownWrap.setAttribute('aria-label',`添加第 ${level.id} 关图片`);ownWrap.onclick=()=>openCompareAdd(level.id);ownWrap.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openCompareAdd(level.id);}};}own.append(ownLabel,ownWrap);let note=null;if(entry && typeof entry==='object' && entry.imageNote){note=document.createElement('div');note.className='compare-image-note';const label=document.createElement('strong');label.textContent='图片备注';const content=document.createElement('div');content.textContent=entry.imageNote;note.append(label,content);}const parts=(path||'').split('/').pop().replace(/\.[^.]+$/,'').split('_');const valid=parts[0]==='pattern' && /^\d+$/.test(parts[2]||'') && /^\d+$/.test(parts[3]||'') && /^\d+$/.test(parts[4]||'') && /^\d+$/.test(parts[5]||'');own.append(compareDetails(valid?parts[2]:path?'无法识别':'未配置',valid?`${parts[3]} × ${parts[4]}`:path?'无法识别':'未配置',valid?`${parts[5]} 色`:path?'无法识别':'未配置'));if(note)own.append(note);const competitor=document.createElement('div');competitor.className='compare-side';const compLabel=document.createElement('div');compLabel.className='compare-label';compLabel.textContent=projectNames[project];competitor.append(compLabel,wrap);competitor.append(compareDetails(level.active,`${level.width} × ${level.height}`,`${level.colors} 色`));columns.append(own,competitor);pair.append(columns);currentObserver.observe(canvas);
    return pair;
  }
    currentObserver.observe(canvas);
    return card;
  }, progressive);
  $('competitor-count').textContent = `${rows.length} 关`;
  $('competitor-empty').hidden = rows.length !== 0;
}
$('competitor-close').onclick=$('competitor-back').onclick=()=>$('competitor-info').close();$('competitor-colors').onchange=$('competitor-mode').onchange=$('compare-status').onchange=render;$('reset-competitor').onclick=()=>{$('competitor-colors').value='';$('competitor-mode').value='';$('compare-status').value='';clearLevelRange();render({progressive:true});};$('competitor-clean').onclick=()=>{let active=$('competitor-grid').classList.toggle('clean-view');$('competitor-clean').setAttribute('aria-pressed',String(active));$('competitor-clean').textContent=active?'退出纯净模式':'纯净模式';};loadProject();

$('compare-mode').onclick=async()=>{if(editing||projectLoading||!catalog.length)return;if(!comparison){try{const response=await fetch('/levels/api/levels',{cache:'no-store'});if(!response.ok)throw Error();ownLevels=await response.json();await refreshArtRequests();}catch{alert('无法读取关卡或美术需求数据，请重新登录或检查服务。');return;}}comparison=!comparison;if(!comparison){$('competitor-edit').hidden=true;unlockClicks=0;}$('compare-info-controls').hidden=!comparison;$('competitor-grid').classList.toggle('compare-grid',comparison);$('competitor-grid').classList.toggle('compare-show-details',comparison && showDetails);$('compare-mode').setAttribute('aria-pressed',String(comparison));$('compare-mode').textContent=comparison?'退出 1v1 对比':'1v1 关卡图对比';render();};

function showCompareInfo(title,cells,size,color){$('competitor-title').textContent=title;$('competitor-cells').textContent=cells;$('competitor-size').textContent=size;$('competitor-color').textContent=color;$('competitor-info').showModal();}

function compareDetails(cells,size,color){const block=document.createElement('div');block.className='compare-details';for(const [label,value] of [['方块数量',cells],['颜色数',color],['图大小',size]]){const line=document.createElement('div');const name=document.createElement('span');name.textContent=label;const val=document.createElement('strong');val.textContent=value;line.append(name,val);block.append(line);}return block;}
$('compare-info-toggle').onclick=()=>{showDetails=!showDetails;$('competitor-grid').classList.toggle('compare-show-details',showDetails);$('compare-info-toggle').setAttribute('aria-pressed',String(showDetails));$('compare-info-toggle').textContent=showDetails?'隐藏关卡信息':'显示关卡信息';};

let reviewingId=null, reviewingSnapshot, reviewingBusy=false;
function openCompareReview(id){$('compare-apply-status').textContent='';reviewingId=id;reviewingSnapshot=JSON.stringify(ownLevels[id] ?? null);const review=reviewOf(ownLevels[id]) || {};$('compare-review-title').textContent=`第 ${id} 关确认`;document.querySelectorAll('input[name="compare-review-status"]').forEach(el=>el.checked=el.value===(review.status||''));$('compare-review-note').value=review.note||'';$('compare-modified-path').value=review.modifiedPath||'';updateModifiedPath();$('compare-review-dialog').showModal();}
$('compare-review-close').onclick=$('compare-review-cancel').onclick=()=>{if(!reviewingBusy)$('compare-review-dialog').close();};
$('compare-review-form').onsubmit=async event=>{
  event.preventDefault();
  if(reviewingBusy)return;
  reviewingBusy=true;
  const controls=[...$('compare-review-form').elements];
  for(const control of controls)control.disabled=true;
  try {
    const response=await fetch('/levels/api/levels',{cache:'no-store'});
    if(!response.ok)throw Error();
    const current=await response.json();
    if(JSON.stringify(current[reviewingId]??null)!==reviewingSnapshot){alert('该关卡已被修改，请退出对比模式后重新进入，再重试。');return;}
    const existing=current[reviewingId];
    const entry=typeof existing==='string'?{path:existing}:{...(existing||{})};
    const status=document.querySelector('input[name="compare-review-status"]:checked')?.value||'';
    const note=$('compare-review-note').value.trim(),modifiedPath=$('compare-modified-path').value.trim();
    setReview(entry,status||note||modifiedPath?{...reviewOf(entry),status,note,modifiedPath}:null);
    if(Object.keys(entry).some(key=>key!=='path')||entry.path)current[reviewingId]=entry;else delete current[reviewingId];
    const saved=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','If-Match':response.headers.get('ETag'),'X-Level-Action':'compare-review'},body:JSON.stringify(current)});
    if(saved.status===409){alert('其他人刚刚修改了数据，请重试。');return;}
    if(!saved.ok)throw Error();
    ownLevels=current;$('compare-review-dialog').close();render();
  }catch{alert('保存失败，请检查服务连接并重试。');}
  finally{reviewingBusy=false;for(const control of controls)control.disabled=false;}
};

function updateModifiedPath() {
  const status = document.querySelector('input[name="compare-review-status"]:checked')?.value;
  $('compare-modified-path-wrap').hidden = status !== 'modified';
  $('compare-image-history').hidden = status !== 'confirmed';
  const entry = ownLevels[reviewingId];
  const currentPath = typeof entry === 'string' ? entry : entry?.path;
  const history = Array.isArray(entry?.imageHistory) ? entry.imageHistory : [];
  const names = history.map(item => item.name);
  if (!names.length && currentPath) names.push(currentPath.split(/[\\/]/).pop());
  $('compare-image-history-list').replaceChildren(...names.map((name, index) => {
    const item = document.createElement('li');
    const start = name.indexOf('pattern_');
    item.textContent = `第 ${index + 1} 次：${start < 0 ? name : name.slice(start)}`;
    return item;
  }));
}
$('compare-review-dialog').oncancel = event => { if (reviewingBusy) event.preventDefault(); };
$('compare-apply').onclick = async () => {
  if (reviewingBusy) return;
  const modifiedPath = $('compare-modified-path').value.trim();
  if (!modifiedPath) { $('compare-apply-status').textContent = '请填写修改后的图片路径（名称）。'; return; }
  reviewingBusy = true;
  const controls = [...$('compare-review-form').elements];
  for (const control of controls) control.disabled = true;
  $('compare-apply-status').textContent = '正在查找并应用图片…';
  try {
    const read = await fetch('/levels/api/levels', { cache: 'no-store' });
    if (!read.ok) throw Error('无法读取关卡，请检查服务连接。');
    const current = await read.json();
    if (JSON.stringify(current[reviewingId] ?? null) !== reviewingSnapshot) {
      throw Error('该关卡已被修改，请关闭弹窗，退出对比模式后重新进入，再确认并应用。');
    }
    const response = await fetch('/levels/api/apply-modified-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': read.headers.get('ETag'), 'X-Level-Action': 'apply-modified-image' },
      body: JSON.stringify({ project, id: reviewingId, modifiedPath, note: $('compare-review-note').value.trim() }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '应用失败，请检查服务连接后重试。');
    ownLevels = result;
    render();
    openCompareReview(reviewingId);
    $('compare-apply-status').textContent = '';
  } catch (error) {
    $('compare-apply-status').textContent = error.message;
  } finally {
    reviewingBusy = false;
    for (const control of controls) control.disabled = false;
  }
};
document.querySelectorAll('input[name="compare-review-status"]').forEach(input=>input.addEventListener('change',updateModifiedPath));

let createRevision = null, createImagePath = '', creatingLevel = false;
$('compare-create').onclick = async () => {
  if (reviewingBusy) return;
  createImagePath = $('compare-modified-path').value.trim();
  if (!createImagePath) {
    $('compare-apply-status').textContent = '请填写修改后的图片路径（名称）。';
    return;
  }
  reviewingBusy = true;
  $('compare-create').disabled = true;
  $('compare-apply-status').textContent = '';
  try {
    const response = await fetch('/levels/api/levels', { cache: 'no-store' });
    if (!response.ok) throw Error('无法读取关卡，请检查服务连接或重新登录。');
    const current = await response.json();
    if (JSON.stringify(current[reviewingId] ?? null) !== reviewingSnapshot) {
      throw Error('该关卡已被修改，请关闭弹窗，退出对比模式后重新进入，再确认并新建。');
    }
    createRevision = response.headers.get('ETag');
    if (!createRevision) throw Error('无法读取关卡版本，请刷新页面后重试。');
    const available = Array.from({ length: 1500 }, (_, index) => index + 1).find(id => {
      const entry = current[id];
      return !(typeof entry === 'string' ? entry.trim() : entry?.path);
    });
    $('compare-create-id').value = '';
    $('compare-create-hint').textContent = available ? `当前没有配图且 ID 最小的关卡为 ${available}` : '当前 1～1500 关均已配图';
    $('compare-create-status').textContent = '';
    $('compare-create-dialog').showModal();
  } catch (error) {
    $('compare-apply-status').textContent = error.message;
  } finally {
    reviewingBusy = false;
    $('compare-create').disabled = false;
  }
};
$('compare-create-close').onclick = $('compare-create-cancel').onclick = () => {
  if (!creatingLevel) $('compare-create-dialog').close();
};
$('compare-create-dialog').oncancel = event => { if (creatingLevel) event.preventDefault(); };
$('compare-create-form').onsubmit = async event => {
  event.preventDefault();
  if (creatingLevel) return;
  const value = $('compare-create-id').value.trim();
  if (!/^[1-9]\d{0,3}$/.test(value) || Number(value) > 1500) {
    $('compare-create-status').textContent = '请输入 1～1500 的有效关卡 ID。';
    return;
  }
  creatingLevel = true;
  const controls = [...$('compare-create-form').elements];
  for (const control of controls) control.disabled = true;
  $('compare-create-status').textContent = '正在查找图片并新建关卡…';
  try {
    const response = await fetch('/levels/api/create-from-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': createRevision, 'X-Level-Action': 'single-entry' },
      body: JSON.stringify({ project, id: Number(value), sourceId: reviewingId, modifiedPath: createImagePath }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '新建失败，请检查服务连接后重试。');
    ownLevels = result;
    render();
    $('compare-create-dialog').close();
    openCompareReview(reviewingId);
    $('compare-apply-status').textContent = `已新建第 ${value} 关`;
  } catch (error) {
    $('compare-create-status').textContent = error.message;
  } finally {
    creatingLevel = false;
    for (const control of controls) control.disabled = false;
  }
};

function setCompareEditing(active){editing=active;$('competitor-range-toggle').hidden=active;if(active)setLevelRangeOpen(false);$('competitor-edit').hidden=true;$('competitor-cancel').hidden=!active;$('competitor-save').hidden=!active;for(const id of ['competitor-project','competitor-colors','competitor-mode','compare-status','reset-competitor','compare-mode'])$(id).disabled=active;if(active){$('competitor-colors').value='';$('competitor-mode').value='';$('compare-status').value='';}render();}
function unlockEdit(){if(editing||projectLoading||!catalog.length)return;clearTimeout(unlockTimer);if(++unlockClicks>=8){$('competitor-edit').hidden=false;unlockClicks=0;}}
$('competitor-unlock').onclick=unlockEdit;$('competitor-unlock').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();unlockEdit();}};
$('competitor-edit').onclick=async()=>{try{const response=await fetch('/levels/api/levels',{cache:'no-store'});if(!response.ok)throw Error();ownLevels=await response.json();editRevision=response.headers.get('ETag');if(!editRevision)throw Error();editDraft=Array.from({length:1500},(_,i)=>ownLevels[i+1]??null);if(!comparison){comparison=true;$('compare-info-controls').hidden=false;$('competitor-grid').classList.add('compare-grid');$('competitor-grid').classList.toggle('compare-show-details',showDetails);$('compare-mode').setAttribute('aria-pressed','true');$('compare-mode').textContent='退出 1v1 对比';}setCompareEditing(true);}catch{alert('无法读取当前关卡，请检查服务连接或重新登录。');}};
$('competitor-cancel').onclick=()=>{if(confirm('放弃本次添加和拖动的修改吗？')){editDraft=[];setCompareEditing(false);}};
$('competitor-save').onclick=async()=>{const next={...ownLevels};for(let i=1;i<=1500;i++){if(editDraft[i-1])next[i]=editDraft[i-1];else delete next[i];}try{const response=await fetch('/levels/api/levels',{method:'POST',headers:{'Content-Type':'application/json','If-Match':editRevision,'X-Level-Action':'reorder-delete'},body:JSON.stringify(next)});if(response.status===409){alert('其他人已修改关卡。请取消编辑、重新进入后再试，以免覆盖他人的内容。');return;}if(!response.ok)throw Error();ownLevels=next;editDraft=[];setCompareEditing(false);alert('关卡调整已保存。');}catch{alert('保存失败，请检查服务连接后重试；当前草稿仍保留。');}};
let addSnapshot;
function openCompareAdd(id) {
  addId=id;
  addSnapshot=JSON.stringify(ownLevels[id] ?? null);
  $('compare-add-title').textContent=`添加第 ${id} 关图片`;
  $('compare-add-path').value='';
  $('compare-add-submit').textContent=editing ? '添加到草稿' : '保存图片';
  $('compare-add-dialog').showModal();
}
$('compare-add-close').onclick=$('compare-add-cancel').onclick=()=>$('compare-add-dialog').close();
$('compare-add-dialog').oncancel=event=>{
  if($('compare-add-submit').disabled)event.preventDefault();
};
$('compare-add-form').onsubmit=async e=>{
  e.preventDefault();
  let path=$('compare-add-path').value.trim().replace(/^["']|["']$/g, '');
  if (!path) return;
  if(path.startsWith('/') && !path.startsWith('/Volumes/ArtPuzzle/GemCrew/pixel/')){
    alert('请填写 /Volumes/ArtPuzzle/GemCrew/pixel/ 下的图片绝对路径，或包含 pattern_ 的图片名称。');
    return;
  }
  const button=$('compare-add-submit');
  if(button.disabled)return;
  button.disabled=true;
  $('compare-add-close').disabled=$('compare-add-cancel').disabled=true;
  try {
    if (!path.startsWith('/')) {
      const response = await fetch('/levels/api/resolve-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: path }),
      });
      if (!(response.headers.get('content-type') || '').includes('application/json')) {
        throw Error('无法查找图片，请检查服务连接或重新登录。');
      }
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '查找图片失败，请重试。');
      path = result.path;
    }
    let current, revision;
    if(!editing){
      const response=await fetch('/levels/api/levels',{cache:'no-store'});
      if(!response.ok)throw Error();
      current=await response.json();
      revision=response.headers.get('ETag');
      if(!revision)throw Error();
      if(JSON.stringify(current[addId] ?? null)!==addSnapshot){
        alert('该关卡已被修改，请关闭弹窗，退出对比模式后重新进入，再确认图片。');
        return;
      }
    }
    const key=p=>p.normalize('NFC').split('/').reduce((a,x)=>{
      if(x==='..')a.pop();else if(x&&x!=='.')a.push(x);return a;
    },[]).join('/');
    const entries=editing ? editDraft.map((entry,i)=>[i+1,entry]) : Object.entries(current);
    const duplicates=entries.flatMap(([id,entry])=>{
      const existing=typeof entry==='string'?entry:entry?.path;
      return existing&&key(existing)===key(path)?[id]:[];
    });
    if(duplicates.length&&!confirm(`该图片已用于第 ${duplicates.join('、')} 关，仍要添加吗？`))return;
    const previous=editing ? editDraft[addId-1] : current[addId];
    const entry=previous&&typeof previous==='object'?{...previous,path}:path;
    if(editing)editDraft[addId-1]=entry;
    else {
      current[addId]=entry;
      const saved=await fetch('/levels/api/levels',{
        method:'POST',
        headers:{'Content-Type':'application/json','If-Match':revision,'X-Level-Action':'single-entry'},
        body:JSON.stringify(current),
      });
      if(saved.status===409){
        alert('其他人刚刚修改了数据，请刷新页面后重新确认并保存。');
        return;
      }
      if(!saved.ok)throw Error();
      ownLevels=current;
    }
    $('compare-add-dialog').close();
    const y=window.scrollY;
    render();
    window.scrollTo(0,y);
  } catch (error) {
    alert(error.message || '保存失败，请检查服务连接后重试；图片地址仍保留在弹窗中。');
  } finally {
    button.disabled=false;
    $('compare-add-close').disabled=$('compare-add-cancel').disabled=false;
  }
};
