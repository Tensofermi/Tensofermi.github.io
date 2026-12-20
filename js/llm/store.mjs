// Saved model connections, shared by every app on this site (same origin, same storage).
// Settings live in localStorage. Keys live in sessionStorage (this tab only) unless the user
// ticks "remember on this device", which moves them to localStorage.

import { createClient } from './client.mjs';
import { providerById } from './providers.mjs';

const PROFILES = 'llm.profiles.v1';
const ACTIVE = 'llm.active.v1';
const KEY = id => 'llm.key.' + id;
export const CHANGE_EVENT = 'llm-connections-change';

function storage(kind) {
  try { const s = globalThis[kind]; s?.getItem('x'); return s || null; } catch { return null; }
}
const local = () => storage('localStorage');
const session = () => storage('sessionStorage');
const memory = new Map();   // fallback when storage is blocked

function readJSON(store, name, fallback) {
  try { const raw = store?.getItem(name); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}

function announce() {
  try { globalThis.dispatchEvent?.(new CustomEvent(CHANGE_EVENT)); } catch { /* not in a page */ }
}

export function listProfiles() {
  const list = readJSON(local(), PROFILES, memory.get(PROFILES) || []);
  return Array.isArray(list) ? list.filter(p => p && p.id && p.provider) : [];
}

export function getProfile(id) {
  return listProfiles().find(p => p.id === id) || null;
}

export function keyFor(id) {
  if (!id) return '';
  return session()?.getItem(KEY(id)) || local()?.getItem(KEY(id)) || memory.get(KEY(id)) || '';
}

export function isRemembered(id) {
  return !!local()?.getItem(KEY(id));
}

export function describe(profile) {
  if (!profile) return 'Not connected';
  return `${providerById(profile.provider).label} · ${profile.model || 'no model'}`;
}

export function saveProfile(profile, { key, remember = false } = {}) {
  const id = profile.id || (globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
  const clean = {
    id, provider: profile.provider, baseUrl: String(profile.baseUrl || '').trim(), model: String(profile.model || '').trim(),
    label: String(profile.label || '').trim(), updatedAt: Date.now(),
  };
  const list = listProfiles().filter(p => p.id !== id);
  list.unshift(clean);
  const json = JSON.stringify(list.slice(0, 24));
  if (local()) local().setItem(PROFILES, json); else memory.set(PROFILES, JSON.parse(json));
  if (key !== undefined) {
    session()?.removeItem(KEY(id)); local()?.removeItem(KEY(id)); memory.delete(KEY(id));
    if (key) {
      const target = remember ? local() : session();
      if (target) target.setItem(KEY(id), key); else memory.set(KEY(id), key);
    }
  }
  announce();
  return clean;
}

export function removeProfile(id) {
  const list = listProfiles().filter(p => p.id !== id);
  if (local()) local().setItem(PROFILES, JSON.stringify(list)); else memory.set(PROFILES, list);
  session()?.removeItem(KEY(id)); local()?.removeItem(KEY(id)); memory.delete(KEY(id));
  if (activeId() === id) setActive(list[0]?.id || '');
  announce();
}

export function activeId() {
  return local()?.getItem(ACTIVE) || memory.get(ACTIVE) || '';
}

export function setActive(id) {
  if (local()) { if (id) local().setItem(ACTIVE, id); else local().removeItem(ACTIVE); } else memory.set(ACTIVE, id);
  announce();
}

export function activeProfile() {
  return getProfile(activeId()) || null;
}

// A ready client for a profile, or null when it is incomplete (no model, or a missing key).
export function clientFor(profileOrId, options = {}) {
  const profile = typeof profileOrId === 'string' ? getProfile(profileOrId) : profileOrId;
  if (!profile?.model) return null;
  const key = keyFor(profile.id);
  if (!key && !providerById(profile.provider).keyOptional) return null;
  try {
    return createClient({ provider: profile.provider, baseUrl: profile.baseUrl, model: profile.model, key, ...options });
  } catch { return null; }
}

export function onChange(handler) {
  const run = () => handler();
  globalThis.addEventListener?.(CHANGE_EVENT, run);
  const storageRun = e => { if (!e.key || e.key.startsWith('llm.')) handler(); };
  globalThis.addEventListener?.('storage', storageRun);
  return () => { globalThis.removeEventListener?.(CHANGE_EVENT, run); globalThis.removeEventListener?.('storage', storageRun); };
}
