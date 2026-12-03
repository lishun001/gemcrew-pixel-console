import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { httpError, readBody, redirect } from './http.mjs';

function sendLogin(response, destination, status = 200) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'Referrer-Policy': 'same-origin',
  });
  response.end(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>GemCrew 控制台 · 登录</title>
  <link rel="stylesheet" href="/console.css">
</head>
<body class="login-body">
  <main class="site-login">
    <h1>GemCrew 控制台</h1>
    <form method="post" action="/login">
      <input type="hidden" name="next" value="${destination}">
      <label for="password">网站访问密码</label>
      <input id="password" name="password" type="password" required autofocus autocomplete="current-password">
      ${status === 401 ? '<p role="alert">密码不正确，请重试。</p>' : ''}
      <button class="button button-primary" type="submit">登录</button>
    </form>
  </main>
</body>
</html>`);
}

export function createSiteAuth(passwordFile, pages) {
  const sessions = new Set();
  const password = readFile(passwordFile, 'utf8').then(content => {
    const hash = content.trim();
    if (!/^[a-f0-9]{64}$/i.test(hash)) throw new Error('网站密码摘要格式无效。');
    return Buffer.from(hash, 'hex');
  }).catch(error => {
    console.error('网站密码配置失败：' + error.message);
    return null;
  });

  function hasSession(request) {
    const token = /(?:^|;\s*)gemcrew_site_session=([\w-]+)(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
    return sessions.has(token);
  }

  function destination(value) {
    return pages.has(value) ? value : '/';
  }

  async function handleLogin(request, response, url) {
    if (request.method !== 'GET' && request.method !== 'POST') throw httpError(405, '请求方式无效。');
    const expected = await password;
    if (!expected) throw httpError(503, '网站暂不可用，请联系管理员检查访问密码配置。');

    if (request.method === 'GET') {
      const next = destination(url.searchParams.get('next'));
      return hasSession(request) ? redirect(response, next) : sendLogin(response, next);
    }

    const form = new URLSearchParams(await readBody(request, 4096));
    const next = destination(form.get('next'));
    const actual = createHash('sha256').update(form.get('password') ?? '').digest();
    if (!timingSafeEqual(actual, expected)) return sendLogin(response, next, 401);

    const token = randomBytes(32).toString('base64url');
    sessions.add(token);
    response.setHeader('Set-Cookie', `gemcrew_site_session=${token}; HttpOnly; SameSite=Strict; Path=/`);
    return redirect(response, next);
  }

  return { hasSession, handleLogin };
}
