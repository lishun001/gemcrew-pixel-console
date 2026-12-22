import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';

const [source, destination] = process.argv.slice(2);
if (!source || !destination) throw new Error('用法：node scripts/export-colony-catalog.mjs <LevelAtlas/index.html> <colonyflow.html>');
const html = await readFile(source, 'utf8');
const embedded = /<script id="atlas-offline-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
if (!embedded) throw new Error('未找到 Colony Flow 离线关卡数据。');
const files = JSON.parse(embedded);
function read(name) {
  if (typeof files[name] !== 'string') throw new Error(`缺少数据：${name}`);
  return JSON.parse(gunzipSync(Buffer.from(files[name], 'base64')).toString('utf8'));
}
const index = read('data/index.json');
const palette = Object.fromEntries(Object.entries(index.palette).map(([id, color]) => {
  if (!/^#[a-f\d]{6}$/i.test(color.hex)) throw new Error(`调色板颜色无效：${id}`);
  return [id, color.hex];
}));
const ids = new Set();
const levels = index.levels.map(summary => {
  const id = summary.id;
  if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) throw new Error(`关卡编号无效：${id}`);
  ids.add(id);
  const raw = read(`data/levels/${id}.json`), width = raw.SizeX, height = raw.SizeY;
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 1000)) throw new Error(`第 ${id} 关尺寸无效。`);
  const cells = new Map();
  for (const group of raw.ColorData || []) {
    if (!Object.hasOwn(palette, group.ColorIndex)) throw new Error(`第 ${id} 关颜色无效。`);
    for (const cell of group.CubeDataIds || []) {
      const pixel = (cell % height) * width + Math.floor(cell / height);
      if (!Number.isSafeInteger(cell) || cell < 0 || cell >= width * height || cells.has(pixel)) throw new Error(`第 ${id} 关像素越界或重复。`);
      // Colony IDs are column-major, bottom-up; the console uses row-major, bottom-up.
      cells.set(pixel, group.ColorIndex);
    }
  }
  const pixels = [...cells].sort((a, b) => a[0] - b[0]);
  const active = pixels.length, colors = new Set(cells.values()).size;
  if (summary.width !== width || summary.height !== height || summary.food !== active || summary.colors !== colors) throw new Error(`第 ${id} 关原始配置与摘要不一致。`);
  return { id, width, height, active, colors, difficulty: summary.difficulty, features: summary.features,
    columns: summary.columns, boxes: summary.boxes, stored: summary.stored, warnings: summary.warnings, pixels };
}).sort((a, b) => a.id - b.id);
if (levels.length !== index.count) throw new Error('关卡总数与原图鉴不一致。');
const catalog = { format: 1, project: 'colonyflow', name: 'Colony Flow', coordinate: 'row-major-bottom-up',
  sourceGeneratedAt: index.generatedAt, palette, levels };
const payload = { format: 1, project: 'colonyflow', encoding: 'gzip-base64', data: gzipSync(JSON.stringify(catalog)).toString('base64') };
const result = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Colony Flow · 关卡汇总</title><style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;padding:24px;background:#191d25;color:#e9edf4;font:14px/1.6 system-ui,sans-serif}main{max-width:1500px;margin:auto}h1{margin:0}p{color:#aeb7c6}form{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin:20px 0}input,select,button{padding:8px;border:1px solid #444e60;border-radius:6px;background:#232a36;color:inherit;font:inherit}input{width:100px}button{cursor:pointer}#grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:14px}.card{padding:12px;border:1px solid #343d4b;border-radius:12px;min-width:0}.card h2{font-size:15px;margin:0 0 8px}canvas{display:block;width:100%;aspect-ratio:1;object-fit:contain;image-rendering:pixelated;background:#131720;border-radius:8px}.info{margin-top:8px;color:#aeb7c6;font-size:12px}.info div{display:flex;justify-content:space-between;gap:8px}.info span{flex:none}.info strong{color:#e9edf4;min-width:0;text-align:right;overflow-wrap:anywhere}#status{color:#e6b58a}@media(max-width:500px){body{padding:14px}#grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.card{padding:8px}}
</style></head><body><main><h1>Colony Flow · 关卡汇总</h1>
<p>共 ${levels.length} 关。包含关卡图、方块数、颜色数、尺寸、难度及机制摘要。使用原配置颜色；不模拟游戏光照或遮挡。此文件可独立打开，也可供 GemCrew 控制台读取。</p>
<form id="filters"><label>从第 <input id="start" type="number" min="1" value="1"> 关</label><label>到第 <input id="end" type="number" min="1" value="${levels.at(-1).id}"> 关</label><label>颜色数 <select id="colors"><option value="">全部</option></select></label><button>展示</button><button type="button" id="reset">重置</button></form><p id="status" role="status">正在读取…</p><div id="grid"></div></main>
<script id="competitor-catalog" type="application/json">${JSON.stringify(payload)}</script>
<script>
(async()=>{
const $=id=>document.getElementById(id),payload=JSON.parse($('competitor-catalog').textContent),bytes=Uint8Array.from(atob(payload.data),c=>c.charCodeAt(0));
try{
 const data=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
 const names={hiddenFood:'隐藏色块',hiddenBox:'隐藏箱',linked:'连体箱',lock:'锁与钥匙',pipe:'食物管道',cookie:'饼干障碍',door:'食物门',plank:'木板',spawner:'储箱装置',tunnel:'隧道锁',ice:'冰层',special:'特殊类型',priority:'优先箱'};
 for(const n of [...new Set(data.levels.map(l=>l.colors))].sort((a,b)=>a-b))$('colors').add(new Option(n+' 色',n));
 let observer,frame,version=0;
 function render(){const start=Number($('start').value),end=Number($('end').value),color=$('colors').value;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end>data.levels.at(-1).id||start>end){alert('请输入有效关卡区间，起始关不能大于截止关。');return;}
  const token=++version;cancelAnimationFrame(frame);observer?.disconnect();$('grid').replaceChildren();
  const rows=data.levels.filter(l=>l.id>=start&&l.id<=end&&(!color||l.colors===Number(color)));let cursor=0;
  $('status').textContent='展示 '+rows.length+' / '+data.levels.length+' 关';
  observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;observer.unobserve(entry.target);const canvas=entry.target,level=rows[Number(canvas.dataset.index)];canvas.width=level.width;canvas.height=level.height;const ctx=canvas.getContext('2d');for(const [pixel,color]of level.pixels){ctx.fillStyle=data.palette[color];ctx.fillRect(pixel%level.width,level.height-1-Math.floor(pixel/level.width),1,1);}}},{rootMargin:'250px'});
  function batch(){if(token!==version)return;const fragment=document.createDocumentFragment();for(let stop=Math.min(cursor+48,rows.length);cursor<stop;cursor++){const l=rows[cursor],card=document.createElement('article');card.className='card';const title=document.createElement('h2');title.textContent='第 '+l.id+' 关';const canvas=document.createElement('canvas');canvas.dataset.index=cursor;canvas.setAttribute('aria-label','第 '+l.id+' 关图片');const info=document.createElement('div');info.className='info';for(const [name,value]of [['方块数量',l.active],['颜色数',l.colors+' 色'],['图大小',l.width+' × '+l.height],['难度',['normal','hard','super hard'][l.difficulty]??'未知'],['机制',(l.features||[]).map(key=>names[key]||key).join('、')||'无']]){const row=document.createElement('div'),label=document.createElement('span'),content=document.createElement('strong');label.textContent=name;content.textContent=value;row.append(label,content);info.append(row);}card.append(title,canvas,info);fragment.append(card);observer.observe(canvas);}$('grid').append(fragment);if(cursor<rows.length)frame=requestAnimationFrame(batch);}batch();
 }
 $('filters').onsubmit=e=>{e.preventDefault();render();};$('reset').onclick=()=>{$('filters').reset();render();};render();
}catch(error){$('status').textContent='读取失败：'+error.message+'。请使用新版 Chrome、Edge 或 Safari。';}
})();
</script></body></html>\n`;
await writeFile(destination, result);
console.log(`已生成 ${destination}：${levels.length} 关，${levels.reduce((sum, level) => sum + level.active, 0)} 个色块，${Buffer.byteLength(result)} 字节。`);
