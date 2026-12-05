/**
 * Cloudflare Worker CORS Proxy for Jianguoyun (Nutstore) WebDAV.
 *
 * - Strictly locked to https://dav.jianguoyun.com (prevents open-proxy / SSRF abuse)
 * - Stateless passthrough: never logs or stores Authorization headers or file bodies
 * - Restricts browser origins to tensofermi.github.io and localhost by default
 *
 * Deployment:
 * 1. Create a Worker in Cloudflare Dashboard and paste this file.
 * 2. Optional: bind a custom domain for better mobile accessibility in mainland China.
 * 3. In WebDAV Notes -> 连接网盘 -> CORS 转发代理地址, enter:
 *      https://<your-worker-domain>/dav/
 */

const TARGET_ORIGIN = 'https://dav.jianguoyun.com';
const ALLOWED_METHODS = 'GET,HEAD,PUT,POST,DELETE,OPTIONS,PROPFIND,PROPPATCH,MKCOL,COPY,MOVE';
const ALLOWED_HEADERS = 'Authorization,Content-Type,Depth,Destination,If-Match,If-None-Match,Overwrite';
const EXPOSED_HEADERS = 'ETag,Last-Modified,Content-Length,Content-Type';

function isAllowedOrigin(origin) {
  if (!origin) return false;
  return (
    origin === 'https://tensofermi.github.io' ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
}

function buildCorsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': ALLOWED_METHODS,
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    'Access-Control-Expose-Headers': EXPOSED_HEADERS,
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const cors = buildCorsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const inUrl = new URL(request.url);
    if (!inUrl.pathname.startsWith('/dav')) {
      return new Response('Only /dav/* paths are proxied.', { status: 404, headers: cors });
    }

    const targetUrl = new URL(inUrl.pathname + inUrl.search, TARGET_ORIGIN);
    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.delete('Origin');
    forwardHeaders.delete('Referer');
    forwardHeaders.delete('Host');

    const hasBody = !['GET', 'HEAD'].includes(request.method.toUpperCase());
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    const outHeaders = new Headers(upstream.headers);
    for (const [key, value] of Object.entries(cors)) {
      outHeaders.set(key, value);
    }
    // Suppress browser native Basic Auth popup on 401 so frontend can display a clean inline error
    if (upstream.status === 401) {
      outHeaders.delete('WWW-Authenticate');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  },
};
