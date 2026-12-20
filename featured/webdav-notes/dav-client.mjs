/**
 * WebDAV client for browser & Node.js (zero dependencies).
 * Designed for Jianguoyun (Nutstore) and any standard RFC 4918 WebDAV server.
 */

export const JIANGUOYUN_BASE_URL = 'https://dav.jianguoyun.com/dav/';
export const DEFAULT_FOLDER = 'WebDAVNotes';
export const DATA_FILENAME = 'data.json';
export const INDEX_FILENAME = 'index.json';
export const NOTES_DIR = 'notes';

export const HASH_FILE_PREFIX_LEN = 12;

export function legacyNoteFilePath(noteId) {
  const safeId = String(noteId || '').trim();
  if (!safeId || safeId.includes('/') || safeId.includes('\\') || safeId.includes('..')) {
    throw new WebDAVError(`Invalid note ID: ${safeId}`, { code: 'INVALID_NOTE_ID' });
  }
  return `${NOTES_DIR}/${safeId}.md`;
}

export function noteFilePath(noteId, contentHash = '') {
  const safeId = String(noteId || '').trim();
  if (!safeId || safeId.includes('/') || safeId.includes('\\') || safeId.includes('..')) {
    throw new WebDAVError(`Invalid note ID: ${safeId}`, { code: 'INVALID_NOTE_ID' });
  }
  const cleanHash = String(contentHash || '').trim().toLowerCase();
  if (/^[0-9a-f]{8,}$/.test(cleanHash)) {
    const prefixLen = cleanHash.length >= HASH_FILE_PREFIX_LEN ? HASH_FILE_PREFIX_LEN : cleanHash.length;
    return `${NOTES_DIR}/${safeId}.${cleanHash.slice(0, prefixLen)}.md`;
  }
  return `${NOTES_DIR}/${safeId}.md`;
}

export function isSafeNoteFilePath(filePath) {
  const s = String(filePath || '').trim();
  if (!s || !s.startsWith(`${NOTES_DIR}/`) || !s.endsWith('.md')) return false;
  if (s.includes('\\') || s.includes('..')) return false;
  const rel = s.slice(NOTES_DIR.length + 1);
  return Boolean(rel) && !rel.includes('/');
}

/**
 * The SINGLE authoritative WebDAV path currently referenced by an active index item.
 * Used for GC / cleanup liveness checks so legacy `notes/<id>.md` is NOT pinned forever
 * once a note has migrated to a content-addressed `bodyFile`.
 */
export function activeNoteFilePath(item) {
  if (!item || !item.id) return '';
  if (isSafeNoteFilePath(item.bodyFile)) {
    return String(item.bodyFile).trim();
  }
  return legacyNoteFilePath(item.id);
}

/**
 * Candidate WebDAV paths to read a note body:
 * - When `item.bodyFile` is explicitly recorded in index.json: ONLY read `item.bodyFile`
 *   (NEVER fall back to stale legacy `notes/<id>.md`, preventing old body resurrection).
 * - When `item.bodyFile` is absent (pre-existing legacy notes): try legacy `notes/<id>.md`
 *   first (0 wasted 404s on Jianguoyun), then content-addressed fallbacks (12-char / 8-char)
 *   which are still hash-verified by callers.
 */
export function resolveNoteFilePaths(item) {
  if (!item || !item.id) return [];
  if (isSafeNoteFilePath(item.bodyFile)) {
    return [String(item.bodyFile).trim()];
  }
  const candidates = [];
  const pushUnique = (p) => {
    if (p && !candidates.includes(p)) candidates.push(p);
  };
  const cleanHash = String(item.contentHash || '').trim().toLowerCase();
  const hasHash = /^[0-9a-f]{8,}$/.test(cleanHash);
  const legacyPath = legacyNoteFilePath(item.id);

  pushUnique(legacyPath);
  if (hasHash) {
    pushUnique(noteFilePath(item.id, cleanHash));
    if (cleanHash.length >= 8) {
      pushUnique(`${NOTES_DIR}/${String(item.id).trim()}.${cleanHash.slice(0, 8)}.md`);
    }
  }
  return candidates;
}

export class WebDAVError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN', cause = null } = {}) {
    super(message);
    this.name = 'WebDAVError';
    this.status = status;
    this.code = code;
    this.cause = cause;
  }
}

/**
 * UTF-8 safe HTTP Basic Authorization header value.
 */
export function encodeBasicAuth(username, password) {
  const raw = `${username}:${password}`;
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return `Basic ${btoa(binary)}`;
  }
  return `Basic ${Buffer.from(bytes).toString('base64')}`;
}

export function normalizeBaseUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export function normalizeFolder(folder) {
  const cleaned = String(folder || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned;
}

function encodePathSegments(path) {
  return String(path || '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Build target URL, optionally routing through a CORS reverse proxy.
 *
 * Proxy modes supported:
 * 1. Template placeholder: "https://proxy.example.com/?url={url}"
 * 2. Path-prefix reverse proxy (recommended for Cloudflare Workers / Nginx):
 *    proxyUrl = "https://my-dav.workers.dev/dav/"
 *    -> replaces baseUrl with proxyUrl, keeping folder + filename path.
 */
export function buildRequestUrl({ baseUrl, folder = '', filePath = '', proxyUrl = '', trailingSlash = false }) {
  const normBase = normalizeBaseUrl(baseUrl);
  if (!normBase) {
    throw new WebDAVError('Enter the WebDAV server URL first', { code: 'INVALID_CONFIG' });
  }

  const normFolder = normalizeFolder(folder);
  const parts = [];
  if (normFolder) parts.push(encodePathSegments(normFolder));
  if (filePath) parts.push(encodePathSegments(filePath));
  const suffix = parts.join('/');

  let directUrl = suffix ? `${normBase}${suffix}` : normBase;
  if (trailingSlash && !directUrl.endsWith('/')) {
    directUrl += '/';
  }
  const trimmedProxy = String(proxyUrl || '').trim();
  if (!trimmedProxy) {
    return directUrl;
  }

  if (trimmedProxy.includes('{url}')) {
    return trimmedProxy.replace('{url}', encodeURIComponent(directUrl));
  }

  const normProxy = normalizeBaseUrl(trimmedProxy);
  let proxiedUrl = suffix ? `${normProxy}${suffix}` : normProxy;
  if (trailingSlash && !proxiedUrl.endsWith('/')) {
    proxiedUrl += '/';
  }
  return proxiedUrl;
}

export function isJianguoyunUrl(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'dav.jianguoyun.com';
  } catch {
    return false;
  }
}

function classifyHttpError(status, responseText = '') {
  if (status === 401) {
    return new WebDAVError(
      'Authentication failed (401): check the account email and the app-specific password (Jianguoyun rejects the main login password).',
      { status, code: 'AUTH_FAILED' }
    );
  }
  if (status === 403) {
    return new WebDAVError(
      'Access denied (403): check the folder permissions or whether a Jianguoyun limit was reached.',
      { status, code: 'FORBIDDEN' }
    );
  }
  if (status === 404) {
    return new WebDAVError('The remote folder or file does not exist (404).', { status, code: 'NOT_FOUND' });
  }
  if (status === 409) {
    return new WebDAVError(
      'Path conflict (409): the parent folder may not exist. Check the folder name (Jianguoyun cannot write to the root).',
      { status, code: 'CONFLICT' }
    );
  }
  if (status === 412) {
    return new WebDAVError('The cloud file was changed by another device (412); merging and retrying.', {
      status,
      code: 'PRECONDITION_FAILED',
    });
  }
  if (status === 429 || status === 503) {
    return new WebDAVError(
      `Rate limited by the server (${status}): free Jianguoyun WebDAV allows about 600 requests per 30 minutes. Try again later.`,
      { status, code: 'RATE_LIMITED' }
    );
  }
  const detail = responseText ? `：${responseText.slice(0, 120)}` : '';
  return new WebDAVError(`WebDAV request failed (HTTP ${status})${detail}`, {
    status,
    code: 'HTTP_ERROR',
  });
}

export class WebDAVClient {
  constructor(config, { fetchImpl = null } = {}) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl || JIANGUOYUN_BASE_URL);
    this.folder = normalizeFolder(config.folder ?? DEFAULT_FOLDER);
    this.username = String(config.username || '').trim();
    this.password = String(config.password || '');
    this.proxyUrl = String(config.proxyUrl || '').trim();
    this.fetchImpl = fetchImpl || globalThis.fetch.bind(globalThis);
    this._ensuredSubdirs = new Set();
  }

  getAuthHeader() {
    if (!this.username && !this.password) return null;
    return encodeBasicAuth(this.username, this.password);
  }

  urlFor(filePath = '', { trailingSlash = false } = {}) {
    return buildRequestUrl({
      baseUrl: this.baseUrl,
      folder: this.folder,
      filePath,
      proxyUrl: this.proxyUrl,
      trailingSlash,
    });
  }

  urlForSubfolder(subFolderPath) {
    return buildRequestUrl({
      baseUrl: this.baseUrl,
      folder: subFolderPath,
      filePath: '',
      proxyUrl: this.proxyUrl,
      trailingSlash: true,
    });
  }

  async request(method, url, { headers = {}, body = undefined, timeoutMs = 15000 } = {}) {
    const reqHeaders = { ...headers };
    const auth = this.getAuthHeader();
    if (auth) {
      reqHeaders.Authorization = auth;
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers: reqHeaders,
        body,
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      });
      return response;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new WebDAVError('The request timed out. Check the connection and that the proxy is reachable.', {
          code: 'TIMEOUT',
          cause: err,
        });
      }
      const likelyCors = isJianguoyunUrl(this.baseUrl) && !this.proxyUrl;
      const message = likelyCors
        ? 'The browser blocked a cross-origin request (CORS). Jianguoyun cannot be reached directly from a web page; enter a CORS proxy below (for example your own Cloudflare Worker or a local proxy).'
        : 'Network request failed: the server may not allow CORS, the proxy may be unreachable, or you are offline.';
      throw new WebDAVError(message, {
        code: likelyCors ? 'CORS_BLOCKED' : 'NETWORK_ERROR',
        cause: err,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Ensure the configured folder path exists (creates intermediate segments if needed).
   * Doubles as the "login" credential verification step.
   */
  async connectAndEnsureFolder() {
    if (!this.username || !this.password) {
      throw new WebDAVError('Enter the account and app password.', { code: 'INVALID_CONFIG' });
    }

    const folderUrl = this.urlFor('', { trailingSlash: true });
    const res = await this.request('PROPFIND', folderUrl, {
      headers: { Depth: '0' },
    });

    if (res.status === 207 || (res.status >= 200 && res.status < 300)) {
      return { created: false, folderUrl };
    }

    if (res.status === 404 && this.folder) {
      const segments = this.folder.split('/');
      let acc = '';
      for (const seg of segments) {
        acc = acc ? `${acc}/${seg}` : seg;
        const segUrl = this.urlForSubfolder(acc);
        const mk = await this.request('MKCOL', segUrl);
        if (mk.status === 201 || mk.status === 200 || mk.status === 204 || mk.status === 405) {
          continue;
        }
        const text = await mk.text().catch(() => '');
        throw classifyHttpError(mk.status, text);
      }
      return { created: true, folderUrl };
    }

    const text = await res.text().catch(() => '');
    throw classifyHttpError(res.status, text);
  }

  async headFile(filename = DATA_FILENAME) {
    const url = this.urlFor(filename);
    const res = await this.request('HEAD', url);
    if (res.status === 404) {
      return { exists: false, etag: null, lastModified: null };
    }
    if (res.status >= 200 && res.status < 300) {
      return {
        exists: true,
        etag: res.headers.get('etag') || null,
        lastModified: res.headers.get('last-modified') || null,
      };
    }
    // Some WebDAV servers disallow HEAD (405); caller can fall back to GET.
    if (res.status === 405) {
      return { exists: null, etag: null, lastModified: null, unsupported: true };
    }
    const text = await res.text().catch(() => '');
    throw classifyHttpError(res.status, text);
  }

  async readJson(filename = DATA_FILENAME) {
    const url = this.urlFor(filename);
    const res = await this.request('GET', url);
    if (res.status === 404) {
      return { exists: false, data: null, etag: null, lastModified: null };
    }
    if (res.status < 200 || res.status >= 300) {
      const text = await res.text().catch(() => '');
      throw classifyHttpError(res.status, text);
    }
    const raw = await res.text();
    if (!raw.trim()) {
      return {
        exists: true,
        data: null,
        etag: res.headers.get('etag') || null,
        lastModified: res.headers.get('last-modified') || null,
      };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new WebDAVError(`The cloud file ${filename} is not valid JSON; stopped before overwriting it to protect your data.`, {
        code: 'INVALID_JSON',
        cause: err,
      });
    }
    return {
      exists: true,
      data: parsed,
      etag: res.headers.get('etag') || null,
      lastModified: res.headers.get('last-modified') || null,
    };
  }

  async writeJson(filename = DATA_FILENAME, payload, { ifMatch = null, ifNoneMatch = null } = {}) {
    const url = this.urlFor(filename);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (ifMatch) {
      headers['If-Match'] = ifMatch;
    }
    if (ifNoneMatch) {
      headers['If-None-Match'] = ifNoneMatch;
    }
    const res = await this.request('PUT', url, {
      headers,
      body: JSON.stringify(payload, null, 2),
    });
    if (res.status >= 200 && res.status < 300) {
      return {
        etag: res.headers.get('etag') || null,
        lastModified: res.headers.get('last-modified') || null,
      };
    }
    const text = await res.text().catch(() => '');
    throw classifyHttpError(res.status, text);
  }

  /**
   * Ensure a child folder under this.folder exists (e.g. "notes").
   * Memoized per client instance to avoid redundant PROPFIND calls.
   */
  async ensureSubfolder(subDir) {
    const clean = normalizeFolder(subDir);
    if (!clean) return { created: false };
    if (this._ensuredSubdirs.has(clean)) return { created: false };

    const targetUrl = this.urlFor(clean, { trailingSlash: true });
    const check = await this.request('PROPFIND', targetUrl, {
      headers: { Depth: '0' },
    });
    if (check.status === 207 || (check.status >= 200 && check.status < 300)) {
      this._ensuredSubdirs.add(clean);
      return { created: false };
    }
    if (check.status === 404) {
      const segments = clean.split('/');
      let acc = '';
      for (const seg of segments) {
        acc = acc ? `${acc}/${seg}` : seg;
        const mkUrl = this.urlFor(acc, { trailingSlash: true });
        const mk = await this.request('MKCOL', mkUrl);
        if (mk.status === 201 || mk.status === 200 || mk.status === 204 || mk.status === 405) {
          continue;
        }
        const text = await mk.text().catch(() => '');
        throw classifyHttpError(mk.status, text);
      }
      this._ensuredSubdirs.add(clean);
      return { created: true };
    }
    const text = await check.text().catch(() => '');
    throw classifyHttpError(check.status, text);
  }

  async readText(filePath) {
    const url = this.urlFor(filePath);
    const res = await this.request('GET', url);
    if (res.status === 404) {
      return { exists: false, text: null, etag: null, lastModified: null };
    }
    if (res.status < 200 || res.status >= 300) {
      const text = await res.text().catch(() => '');
      throw classifyHttpError(res.status, text);
    }
    const text = await res.text();
    return {
      exists: true,
      text,
      etag: res.headers.get('etag') || null,
      lastModified: res.headers.get('last-modified') || null,
    };
  }

  async writeText(
    filePath,
    content,
    { contentType = 'text/markdown; charset=utf-8', ifMatch = null, ifNoneMatch = null } = {}
  ) {
    const url = this.urlFor(filePath);
    const headers = { 'Content-Type': contentType };
    if (ifMatch) {
      headers['If-Match'] = ifMatch;
    }
    if (ifNoneMatch) {
      headers['If-None-Match'] = ifNoneMatch;
    }
    const res = await this.request('PUT', url, {
      headers,
      body: String(content ?? ''),
    });
    if (res.status >= 200 && res.status < 300) {
      return {
        etag: res.headers.get('etag') || null,
        lastModified: res.headers.get('last-modified') || null,
      };
    }
    const text = await res.text().catch(() => '');
    throw classifyHttpError(res.status, text);
  }

  async deleteFile(filePath) {
    const url = this.urlFor(filePath);
    const res = await this.request('DELETE', url);
    if (res.status === 404 || (res.status >= 200 && res.status < 300)) {
      return { deleted: true, existed: res.status !== 404 };
    }
    const text = await res.text().catch(() => '');
    throw classifyHttpError(res.status, text);
  }
}
