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
        throw httpError(428, '操作未提交或已过期，请刷新页面后手动重试。');
      }
      permits.delete(token);
      request.headers[guardKey] = () => {
        if (Date.now() >= permit.expires || request.aborted || response.destroyed) {
          throw httpError(408, '网络连接不佳，本次操作已过期并取消，请手动重试。');
        }
      };
      assertActionActive(request);
    },
  };
}
