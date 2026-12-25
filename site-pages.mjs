// Public files are an explicit allowlist; all routes still pass through site authentication.
export const consoleTabs = new Map([
  ['/', '像素素材库'],
  ['/levels/', '关卡管理'],
  ['/levels/competitor.html', '竞品关卡'],
  ['/levels/art-requests.html', '美术需求'],
]);
export const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/console.css', ['console.css', 'text/css; charset=utf-8']],
  ['/network-guard.js', ['network-guard.js', 'text/javascript; charset=utf-8']],
  ['/storage-usage.js', ['storage-usage.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/asset-model.js', ['asset-model.js', 'text/javascript; charset=utf-8']],
  ['/asset-gallery.js', ['asset-gallery.js', 'text/javascript; charset=utf-8']],
  ['/levels/', ['levels/index.html', 'text/html; charset=utf-8']],
  ['/levels/competitor.html', ['levels/competitor.html', 'text/html; charset=utf-8']],
  ['/levels/art-requests.html', ['levels/art-requests.html', 'text/html; charset=utf-8']],
  ['/levels/style.css', ['levels/style.css', 'text/css; charset=utf-8']],
  ['/levels/render-cards.js', ['levels/render-cards.js', 'text/javascript; charset=utf-8']],
  ['/levels/guide-inversions.js', ['levels/guide-inversions.js', 'text/javascript; charset=utf-8']],
  ['/levels/app.js', ['levels/app.js', 'text/javascript; charset=utf-8']],
  ['/levels/level-model.js', ['levels/level-model.js', 'text/javascript; charset=utf-8']],
  ['/levels/image-preview.js', ['levels/image-preview.js', 'text/javascript; charset=utf-8']],
  ['/levels/history-view.js', ['levels/history-view.js', 'text/javascript; charset=utf-8']],
  ['/levels/level-card.js', ['levels/level-card.js', 'text/javascript; charset=utf-8']],
  ['/levels/competitor-preview.js', ['levels/competitor-preview.js', 'text/javascript; charset=utf-8']],
  ['/levels/competitor-card.js', ['levels/competitor-card.js', 'text/javascript; charset=utf-8']],
  ['/levels/art-request-images.js', ['levels/art-request-images.js', 'text/javascript; charset=utf-8']],

  ['/levels/competitor.js', ['levels/competitor.js', 'text/javascript; charset=utf-8']],
  ['/levels/art-requests.js', ['levels/art-requests.js', 'text/javascript; charset=utf-8']],
  ['/levels/' + encodeURIComponent('关卡导入模板.csv'), ['levels/关卡导入模板.csv', 'text/csv; charset=utf-8']],
]);

export function consoleNavigation(current) {
  const links = [...consoleTabs].map(([href, label]) =>
    `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('\n');
  return `<header class="console-bar">
    <div class="console-bar-inner">
      <a class="console-brand" href="/">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 2h4v4h4v4h4v4h-4v4h-4v4h-4v-4H6v-4H2v-4h4V6h4z"/>
        </svg>
        GemCrew
      </a>
      <nav class="console-nav" aria-label="控制台功能">
        ${links}
      </nav>
      <details class="storage-usage" id="storage-usage">
        <summary class="button">
          <span>记录空间</span>
          <span class="storage-usage-size" id="storage-usage-total">—</span>
        </summary>
        <div class="storage-usage-panel">
          <p id="storage-usage-status" class="storage-usage-status" role="status">正在读取记录文件大小…</p>
          <dl id="storage-usage-records" class="storage-usage-records" hidden></dl>
        </div>
      </details>
    </div>
  </header>
  <script type="module" src="/storage-usage.js"></script>`;
}

