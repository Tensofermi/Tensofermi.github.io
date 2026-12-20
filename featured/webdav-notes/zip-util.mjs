/**
 * Zero-dependency standard ZIP (PKZIP) creator & parser for WebDAV Notes.
 * - Uses native CompressionStream / DecompressionStream ('deflate-raw') when available,
 *   gracefully falling back to Method 0 (STORE) for creation.
 * - Sets UTF-8 filename flag (bit 11 = 0x0800) so macOS Finder, Windows Explorer,
 *   and CLI `unzip` handle Chinese/Unicode filenames cleanly without mojibake.
 * - Guarded against path traversal and zip bombs during extraction.
 */

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

const MAX_ZIP_ENTRIES = 5000;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB per text/md file
const MAX_TOTAL_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MiB total

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function readStreamBytes(stream, maxBytes = Infinity) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        total += value.length;
        if (total > maxBytes) {
          throw new Error('The archive exceeds the safe size limit');
        }
        chunks.push(value);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  return concatUint8Arrays(chunks);
}

async function tryDeflateRaw(rawBytes) {
  if (typeof CompressionStream === 'undefined' || rawBytes.length < 64) {
    return null;
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const readPromise = readStreamBytes(cs.readable);
    await writer.write(rawBytes);
    await writer.close();
    const compressed = await readPromise;
    // Only use DEFLATE when it actually shrinks the payload
    if (compressed.length < rawBytes.length) {
      return compressed;
    }
    return null;
  } catch {
    return null;
  }
}

async function inflateRaw(compressedBytes, maxBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress DEFLATE ZIP files. Update it or use a JSON backup');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const readPromise = readStreamBytes(ds.readable, maxBytes);
  const writePromise = (async () => {
    try {
      await writer.write(compressedBytes);
      await writer.close();
    } catch {
      // Ignore abort errors when readPromise enforces size limits
    }
  })();
  const out = await readPromise;
  await writePromise;
  return out;
}

/**
 * Sanitize a path segment (folder name or filename stem) so it is safe on macOS, Windows & Linux.
 */
export function sanitizePathSegment(raw, fallback = 'untitled') {
  let s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  // Avoid leading/trailing dots or reserved dot segments
  s = s.replace(/^\.+/, '').replace(/\.+$/, '').trim();
  if (!s || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) {
    s = fallback;
  }
  if (s.length > 80) {
    s = s.slice(0, 80).trim();
  }
  return s || fallback;
}

/**
 * Allocate a unique case-insensitive path inside a ZIP archive.
 */
export function allocateUniqueZipPath(usedLowerSet, dirPrefix, rawStem, ext = '.md') {
  const safeStem = sanitizePathSegment(rawStem, 'untitled');
  const prefix = dirPrefix ? `${dirPrefix.replace(/\/+$/, '')}/` : '';
  let candidate = `${prefix}${safeStem}${ext}`;
  let idx = 2;
  while (usedLowerSet.has(candidate.toLowerCase())) {
    candidate = `${prefix}${safeStem} (${idx})${ext}`;
    idx += 1;
  }
  usedLowerSet.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Normalize an untrusted ZIP entry path, blocking traversal or absolute paths.
 * Returns null if the path is unsafe, hidden AppleDouble metadata, or a directory marker.
 */
export function normalizeZipEntryPath(rawPath) {
  const normalized = String(rawPath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const parts = normalized.split('/').filter((seg) => seg && seg !== '.');
  if (parts.length === 0) return null;
  if (parts.some((seg) => seg === '..')) return null;
  if (parts[0] === '__MACOSX') return null;
  const base = parts[parts.length - 1];
  if (base.startsWith('._') || base === '.DS_Store' || base === 'Thumbs.db') return null;
  return parts.join('/');
}

/**
 * Build a standards-compliant ZIP archive as Uint8Array.
 * @param {Array<{ path: string, content: string | Uint8Array, mtime?: number | Date }>} entries
 * @returns {Promise<Uint8Array>}
 */
export async function createZipUint8Array(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = String(entry.path || '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    if (!cleanPath || cleanPath.endsWith('/')) continue;

    const nameBytes = utf8Encoder.encode(cleanPath);
    const rawBytes =
      entry.content instanceof Uint8Array
        ? entry.content
        : utf8Encoder.encode(String(entry.content ?? ''));

    const compressed = await tryDeflateRaw(rawBytes);
    const method = compressed ? 8 : 0;
    const payload = compressed || rawBytes;
    const checksum = crc32(rawBytes);
    const mtimeDate =
      entry.mtime instanceof Date
        ? entry.mtime
        : typeof entry.mtime === 'number' && Number.isFinite(entry.mtime)
          ? new Date(entry.mtime)
          : new Date();
    const { dosTime, dosDate } = toDosTimeDate(mtimeDate);
    const flags = 0x0800; // UTF-8 filename & comment

    // Local File Header (30 bytes + filename)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    lfh.set(nameBytes, 30);

    // Central Directory Header (46 bytes + filename)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, (3 << 8) | 20, true); // version made by: Unix, 2.0
    cv.setUint16(6, 20, true); // version needed: 2.0
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra length
    cv.setUint16(32, 0, true); // comment length
    cv.setUint16(34, 0, true); // disk number start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0o100644 << 16, true); // external attrs (-rw-r--r--)
    cv.setUint32(42, offset, true); // local header offset
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    offset += lfh.length + payload.length;
  }

  const centralDirBytes = concatUint8Arrays(centralParts);
  const entryCount = centralParts.length;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); // disk number
  ev.setUint16(6, 0, true); // start disk
  ev.setUint16(8, entryCount, true);
  ev.setUint16(10, entryCount, true);
  ev.setUint32(12, centralDirBytes.length, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true); // comment length

  return concatUint8Arrays([...localParts, centralDirBytes, eocd]);
}

export async function createZipBlob(entries) {
  const bytes = await createZipUint8Array(entries);
  return new Blob([bytes], { type: 'application/zip' });
}

/**
 * Parse a ZIP archive ArrayBuffer into a Map<normalizedPath, Uint8Array>.
 * Supports Method 0 (STORE) and Method 8 (DEFLATE).
 */
export async function parseZipArrayBuffer(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length < 22) {
    throw new Error('Not a valid ZIP file (too small)');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate EOCD signature 0x06054b50 scanning backward (max 65535 comment + 22)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= minPos; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error('Could not read the ZIP directory (damaged or unsupported)');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`The ZIP has too many entries (>${MAX_ZIP_ENTRIES}）`);
  }
  if (cdOffset + cdSize > bytes.length) {
    throw new Error('The ZIP directory runs past the end of the file (incomplete file)');
  }

  const files = new Map();
  let ptr = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error('Damaged ZIP directory record');
    }
    const flags = view.getUint16(ptr + 8, true);
    const method = view.getUint16(ptr + 10, true);
    const expectedCrc = view.getUint32(ptr + 16, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);

    const rawName = utf8Decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    const cleanPath = normalizeZipEntryPath(rawName);
    if (!cleanPath) continue;

    if ((flags & 0x0001) !== 0) {
      throw new Error(`"${cleanPath}" in the ZIP is encrypted; password-protected archives are not supported`);
    }
    if (uncompSize > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`"${cleanPath}" in the ZIP exceeds the 25 MB limit`);
    }
    totalUncompressed += uncompSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('The unpacked ZIP would exceed the 150 MB safety limit');
    }

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Damaged ZIP file header: ${cleanPath}`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      throw new Error(`Truncated ZIP data: ${cleanPath}`);
    }

    const compBytes = bytes.subarray(dataStart, dataEnd);
    let plainBytes;
    if (method === 0) {
      plainBytes = compBytes.slice();
    } else if (method === 8) {
      plainBytes = await inflateRaw(compBytes, MAX_SINGLE_FILE_BYTES);
    } else {
      throw new Error(`"${cleanPath}" uses an unsupported compression method (${method})`);
    }

    if (crc32(plainBytes) !== expectedCrc) {
      throw new Error(`"${cleanPath}" failed its CRC-32 check`);
    }
    files.set(cleanPath, plainBytes);
  }

  return files;
}

export function decodeUtf8Bytes(bytes) {
  return utf8Decoder.decode(bytes);
}
