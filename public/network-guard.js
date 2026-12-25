const nativeFetch = window.fetch.bind(window);
const timeoutMs = 5000;
const inFlight = new Set();
let activeAction = null;

class RequestFailure extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function checkResponse(response, body) {
  if (![401, 403, 408, 428, 500, 502, 503, 504].includes(response.status)) return;
  const problem = await (body === undefined ? response.clone() : new Response(body)).json().catch(() => ({}));
  const messages = {
    401: '登录已失效，请保留未保存内容，刷新页面并重新登录后重试。',
    403: '服务器拒绝了本次请求，请确认通过正确的控制台地址访问。',
    408: '本次操作等待超时，已取消，请手动重试。',
    428: '页面操作凭证缺失或已失效，本次操作未执行。请保留未保存内容，刷新页面后重试。',
    500: '服务器处理请求失败（HTTP 500），请联系管理员检查服务。',
    502: '服务器网关暂不可用（HTTP 502），请稍后手动重试。',
    503: problem.error || '服务暂不可用（HTTP 503），请稍后手动重试。',
    504: '服务器网关等待超时（HTTP 504），请刷新确认结果后再操作。',
  };
  throw new RequestFailure(messages[response.status], response.status);
}

export function performNetworkAction(callback) {
  if (activeAction) {
    networkNotice('上一次操作尚未完成，本次点击已忽略，不会排队执行。');
    return Promise.resolve();
  }
  const action = { failed: false, networkElapsed: 0 };
  activeAction = action;
  return Promise.resolve().then(callback).finally(() => {
    if (activeAction === action) activeAction = null;
  });
}

export function networkNotice(message) {
  let area = document.getElementById('network-notices');
  if (!area) {
    area = document.createElement('div'); area.id = 'network-notices';
  }
  const dialogs = [...document.querySelectorAll('dialog[open]')];
  (dialogs.at(-1) || document.body).append(area);
  const notice = document.createElement('div');
  notice.className = 'network-notice'; notice.setAttribute('role', 'alert');
  notice.textContent = message; area.append(notice);
  while (area.childElementCount > 3) area.firstElementChild.remove();
  setTimeout(() => notice.remove(), 7000);
}

// Only one asynchronous button/form action runs at a time. Synchronous controls
// (including close/cancel confirmations) remain available; no clicks are queued.
for (const type of ['click', 'submit', 'change']) {
  document.addEventListener(type, event => {
    const control = event.composedPath().find(node =>
      node instanceof Element && node['on' + type]?.constructor.name === 'AsyncFunction');
    if (!control) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (performance.now() - event.timeStamp > timeoutMs) {
      networkNotice('页面响应延迟，本次点击已过期并忽略，请重新操作。');
      return;
    }
    performNetworkAction(() => control['on' + type].call(control, event)).catch(error => {
      networkNotice(error.message || '操作失败，请手动重试。');
    });
  }, true);
}

export async function guardedFetch(input, options = {}) {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  const method = (options.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const mutation = !['GET', 'HEAD'].includes(method);
  const action = activeAction;
  if (action?.failed) throw new Error('本次操作已停止，请手动重试。');
  const key = method + ':' + url.pathname;
  if (mutation && inFlight.has(key)) {
    networkNotice('该操作正在提交，本次重复操作已忽略，不会排队执行。');
    throw new Error('重复操作已忽略。');
  }
  if (mutation) inFlight.add(key);
  const controller = new AbortController();
  const started = performance.now();
  const remaining = action ? Math.max(0, timeoutMs - action.networkElapsed) : timeoutMs;
  const timer = setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), remaining);
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  try {
    if (!navigator.onLine || remaining <= 0) throw new Error('网络不可用或操作已超时');
    const headers = new Headers(options.headers || (input instanceof Request ? input.headers : undefined));
    if (mutation && url.origin === location.origin) {
      const permit = await nativeFetch('/api/action-permit', {
        cache: 'no-store', headers: { 'X-GemCrew-Console': '1' }, signal,
      });
      await checkResponse(permit);
      if (!permit.ok) throw new RequestFailure(`无法开始操作（HTTP ${permit.status}），请手动重试。`, permit.status);
      const { token } = await permit.json();
      signal.throwIfAborted();
      headers.set('X-GemCrew-Action', token);
    }
    const response = await nativeFetch(input, { ...options, headers, signal });
    // Include downloading the body in the timeout, so callers cannot resume an
    // old action later when a stalled JSON response finally arrives.
    const body = await response.arrayBuffer();
    signal.throwIfAborted();
    await checkResponse(response, body);
    return new Response([204, 205, 304].includes(response.status) ? null : body, {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  } catch (error) {
    if (options.signal?.aborted && !controller.signal.aborted) throw error;
    if (action) action.failed = true;
    const message = error instanceof RequestFailure ? error.message : !navigator.onLine
      ? '浏览器当前处于离线状态，本次操作已停止，请恢复网络后手动重试。'
      : mutation
        ? '请求超时或连接中断，本次操作已停止，不会自动重试。若已提交保存，请刷新确认结果后再操作。'
        : '请求超时或连接中断，已停止等待，请手动重试。';
    networkNotice(message);
    throw new Error(message, { cause: error });
  } finally {
    clearTimeout(timer);
    if (action) action.networkElapsed += performance.now() - started;
    if (mutation) inFlight.delete(key);
  }
}
