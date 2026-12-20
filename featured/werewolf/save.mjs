import { restoreState } from './rules.mjs';
import { validateCheckpoint } from './playback.mjs';

export const SAVE_KEY = 'featured.werewolf.save';
const VERSION = 1;

export function readSave(storage = localStorage) {
  const raw = storage.getItem(SAVE_KEY);
  if (raw === null) return null;
  const save = JSON.parse(raw);
  if (save?.version !== VERSION || !Number.isSafeInteger(save.revision) || save.revision < 1
    || !['local', 'model'].includes(save.mode)
    || !save.memory || typeof save.memory !== 'object' || !save.usage || typeof save.usage !== 'object') {
    throw new Error('Cannot read a save from this version.');
  }
  const connection = save.mode === 'model' ? validateConnection(save.connection) : null;
  return {
    revision: save.revision, state: restoreState(save.state), mode: save.mode,
    connection, memory: save.memory, usage: save.usage, presentation: validateCheckpoint(save.presentation),
  };
}

function validateConnection(connection) {
  if (typeof connection?.baseUrl !== 'string' || typeof connection.model !== 'string' || !connection.model.trim()) {
    throw new Error('The save is missing the model connection details.');
  }
  const destination = new URL(connection.baseUrl);
  if (!['https:', 'http:'].includes(destination.protocol) || destination.username || destination.password
    || destination.search || destination.hash) throw new Error('The request URL in the save is invalid.');
  return { baseUrl: destination.href, model: connection.model };
}

export function writeSave({ state, mode, connection, memory, usage, presentation }, expectedRevision, storage = localStorage) {
  const old = storage.getItem(SAVE_KEY);
  if (expectedRevision !== null && JSON.parse(old ?? 'null')?.revision !== expectedRevision) {
    throw new Error('The save was updated in another tab. Load the save again.');
  }
  let previousRevision = expectedRevision ?? 0;
  if (expectedRevision === null && old !== null) {
    try {
      const oldRevision = JSON.parse(old)?.revision;
      if (Number.isSafeInteger(oldRevision) && oldRevision > 0) previousRevision = oldRevision;
    } catch {
      // A new game can replace an earlier damaged save.
    }
  }
  const revision = previousRevision + 1;
  const savedConnection = mode === 'model' ? validateConnection(connection) : null;
  storage.setItem(SAVE_KEY, JSON.stringify({ version: VERSION, revision, state, mode, connection: savedConnection, memory, usage, presentation }));
  return revision;
}

export function clearSave(storage = localStorage) {
  storage.removeItem(SAVE_KEY);
}
