export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

export async function readBody(request, maximum) {
  if (Number(request.headers['content-length']) > maximum) {
    throw httpError(413, '请求内容过大。');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maximum) throw httpError(413, '请求内容过大。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function redirect(response, location) {
  response.writeHead(303, { Location: location });
  response.end();
}
