#!/usr/bin/env node
/**
 * Zero-dependency local CORS proxy for testing Jianguoyun WebDAV from browser.
 *
 * Usage (Node >= 18):
 *   node featured/webdav-notes/proxy/local-proxy.mjs
 *
 * Environment variables (optional):
 *   PORT=8787
 *   HOST=127.0.0.1
 *   TARGET_ORIGIN=https://dav.jianguoyun.com
 */

import http from 'node:http';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const TARGET_ORIGIN = (process.env.TARGET_ORIGIN || 'https://dav.jianguoyun.com').replace(/\/+$/, '');

const ALLOWED_METHODS = 'GET,HEAD,PUT,POST,DELETE,OPTIONS,PROPFIND,PROPPATCH,MKCOL,COPY,MOVE';
const ALLOWED_HEADERS = 'Authorization,Content-Type,Depth,Destination,If-Match,If-None-Match,Overwrite';
const EXPOSED_HEADERS = 'ETag,Last-Modified,Content-Length,Content-Type';

function setCorsHeaders(req, res) {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
  res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
  res.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqPath = req.url || '/';
  if (!reqPath.startsWith('/dav')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Only /dav/* paths are proxied.');
    return;
  }

  try {
    const targetUrl = `${TARGET_ORIGIN}${reqPath}`;
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (['host', 'origin', 'referer', 'connection', 'content-length'].includes(lower)) {
        continue;
      }
      if (value !== undefined) {
        headers[key] = Array.isArray(value) ? value.join(', ') : value;
      }
    }

    const method = (req.method || 'GET').toUpperCase();
    const hasBody = !['GET', 'HEAD'].includes(method);
    const body = hasBody ? await readRequestBody(req) : undefined;

    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody && body && body.length > 0 ? body : undefined,
      redirect: 'manual',
    });

    const outHeaders = {};
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower === 'transfer-encoding' || lower === 'content-encoding') return;
      if (upstream.status === 401 && lower === 'www-authenticate') return;
      outHeaders[key] = value;
    });

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, outHeaders);
    res.end(buf);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: `Upstream proxy error: ${err?.message || err}` }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`WebDAV CORS proxy listening at http://${HOST}:${PORT}/dav/ -> ${TARGET_ORIGIN}/dav/`);
  console.log('Never logs Authorization headers. Press Ctrl+C to stop.');
});
