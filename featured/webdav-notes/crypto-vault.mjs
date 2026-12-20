/**
 * Local credential encryption helper using Web Crypto API (PBKDF2-SHA256 + AES-GCM-256).
 * Works in modern browsers (HTTPS / localhost) and Node.js >= 20.
 */

export const PBKDF2_ITERATIONS = 600000;
const LEGACY_V1_ITERATIONS = 150000;
export const MIN_PASSPHRASE_LENGTH = 8;

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto is not available (use HTTPS and a modern browser).');
  }
  return subtle;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') return btoa(binary);
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

async function deriveAesKey(passphrase, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const subtle = getSubtle();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    enc.encode(String(passphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecret(plaintext, passphrase) {
  if (!passphrase || String(passphrase).length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Choose a local passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  const subtle = getSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(String(plaintext))
  );
  return {
    v: 2,
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptSecret(vault, passphrase) {
  if (!vault || !vault.salt || !vault.iv || !vault.ct) {
    throw new Error('The saved encrypted credentials are invalid.');
  }
  const subtle = getSubtle();
  const salt = base64ToBytes(vault.salt);
  const iv = base64ToBytes(vault.iv);
  const ct = base64ToBytes(vault.ct);
  const iterations =
    Number.isInteger(vault.iter) && vault.iter >= 100000 && vault.iter <= 5000000
      ? vault.iter
      : LEGACY_V1_ITERATIONS;
  const key = await deriveAesKey(passphrase, salt, iterations);
  try {
    const plainBuf = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('Wrong passphrase. Try again.');
  }
}
