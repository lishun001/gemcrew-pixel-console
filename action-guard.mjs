import { randomUUID } from 'node:crypto';
import { httpError } from './http.mjs';

const guardKey = Symbol('requestActionGuard');
const lifetime = 5000;

export function assertActionActive(request) {
  request?.headers?.[guardKey]?.();
}

export function createActionGuard() {
  const permits = new Map();
  return {
    issue(request) {
      const now = Date.now();
      for (const [token, permit] of permits) if (permit.expires <= now) permits.delete(token);
      if (permits.size >= 10000) throw httpError(503, '操作过多，请稍后手动重试。');
      const token = randomUUID();
      permits.set(token, { expires: now + lifetime, session: request.headers.cookie });
      return { token };
    },
    attach(request, response) {
      const token = request.headers['x-gemcrew-action'];
      const permit = permits.get(token);
      if (!permit || permit.session !== request.headers.cookie) {
        throw httpError(428, '页面操作凭证缺失或已失效，本次操作未执行。请保留未保存内容，刷新页面后重试。');
      }
      permits.delete(token);
      request.headers[guardKey] = () => {
        if (Date.now() >= permit.expires || request.aborted || response.destroyed) {
          throw httpError(408, '本次操作等待超时或连接已关闭，已取消，请手动重试。');
        }
      };
      assertActionActive(request);
    },
  };
}
