import { checkGuideInversions } from './guide-inversions.js?v=guide-types1';

const $ = id => document.getElementById(id);

function imageInfo(path) {
  const name = path.split('/').pop() || '';
  const parts = name.replace(/\.[^.]+$/, '').split('_');
  const valid = parts[0] === 'pattern' && /^\d+$/.test(parts[2] || '') &&
    /^\d+$/.test(parts[3] || '') && /^\d+$/.test(parts[4] || '') && /^\d+$/.test(parts[5] || '');
  return {
    cells: valid ? `${parts[2]} 格` : path ? '无法识别' : '未配置',
    color: valid ? `${parts[5]} 色` : path ? '无法识别' : '未配置',
    size: valid ? `${parts[3]} × ${parts[4]}` : path ? '无法识别' : '未配置',
  };
}

function makeDetails(path) {
  const info = imageInfo(path);
  const details = document.createElement('div');
  details.className = 'compare-details';
  for (const [label, value] of [['方块数量', info.cells], ['颜色数', info.color], ['图大小', info.size]]) {
    const line = document.createElement('div');
    const name = document.createElement('span');
    name.textContent = label;
    const content = document.createElement('strong');
    content.textContent = value;
    line.append(name, content);
    details.append(line);
  }
  return details;
}

function makeSide(label, path, levelId) {
  const side = document.createElement('div');
  side.className = 'compare-side';
  const title = document.createElement('div');
  title.className = 'compare-label';
  title.textContent = label;
  const imageWrap = document.createElement('div');
  imageWrap.className = 'image-wrap';
  if (path) {
    const image = document.createElement('img');
    image.alt = `${label} · 第 ${levelId} 关`;
    image.loading = 'lazy';
    image.src = '/levels/api/image?path=' + encodeURIComponent(path);
    image.onerror = () => {
      image.remove();
      const message = document.createElement('span');
      message.className = 'placeholder';
      message.textContent = '图片无法读取';
      imageWrap.append(message);
    };
    imageWrap.append(image);
  } else {
    const message = document.createElement('span');
    message.className = 'placeholder';
    message.textContent = '未配置图片';
    imageWrap.append(message);
  }
  side.append(title, imageWrap, makeDetails(path));
  return side;
}

function render(levels, demands) {
  const grid = $('art-request-grid');
  const fragment = document.createDocumentFragment();
  for (const demand of demands) {
    const entry = levels[demand.id];
    const guideEntry = levels[demand.guideId];
    const levelPath = typeof entry === 'string' ? entry : entry?.path || '';
    const guidePath = typeof guideEntry === 'string' ? guideEntry : guideEntry?.path || '';
    const pair = document.createElement('article');
    pair.className = 'card compare-pair';
    const heading = document.createElement('div');
    heading.className = 'compare-heading';
    heading.textContent = `第 ${demand.id} 关 · ${demand.mechanism} · 参考第 ${demand.guideId} 关`;
    const columns = document.createElement('div');
    columns.className = 'compare-columns';
    columns.append(makeSide('美术参考', guidePath, demand.guideId), makeSide('GEMCREW', levelPath, demand.id));
    pair.append(heading, columns);
    fragment.append(pair);
  }
  grid.replaceChildren(fragment);
  $('art-request-count').textContent = `${demands.length} 项`;
  $('art-request-empty').hidden = demands.length !== 0;
}

async function load() {
  try {
    const response = await fetch('/levels/api/levels', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取关卡数据，请检查服务连接或重新登录。');
    const levels = await response.json();
    const { inversions } = checkGuideInversions(levels);
    render(levels, inversions);
  } catch (error) {
    $('art-request-count').textContent = '读取失败';
    $('art-request-error').textContent = error.message || '无法读取美术需求。';
    $('art-request-error').hidden = false;
  }
}

load();
