import { readFile, writeFile, mkdir, rename, access } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function createStorage(dataDir, accessibleDir, validate) {
  const pointer = path.join(dataDir, 'storage.json');
  const roots = { private: dataDir, accessible: accessibleDir };
  const read = async file => {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  };
  const location = async () => {
    const setting = await read(pointer);
    if (setting && !Object.hasOwn(roots, setting.location)) throw Error('Invalid storage location');
    return setting?.location || 'private';
  };
  const file = async () => path.join(roots[await location()], 'dashboard.json');
  const atomic = async (destination, value) => {
    const tmp = destination + '.' + randomUUID() + '.tmp';
    await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await rename(tmp, destination);
  };
  const load = async () => {
    const saved = await read(await file());
    if (saved) {
      if (typeof saved.revision !== 'string' || !saved.revision) throw Error('Invalid saved revision');
      validate(saved.config);
    }
    return saved;
  };
  return {
    load,
    save: async value => {
      const selected = await location();
      if (selected === 'private') await mkdir(dataDir, { recursive: true });
      else await access(accessibleDir); // Never silently recreate a missing mount.
      await atomic(await file(), value);
    },
    status: async () => ({
      location: await location(), config_path: await file(),
      accessible_path: path.join(accessibleDir, 'dashboard.json'),
      revision: (await load())?.revision ?? null
    }),
    migrate: async (target, revision) => {
      if (!Object.hasOwn(roots, target)) throw Object.assign(Error('Choose private or accessible storage'), { status: 400 });
      const prior = await load();
      if (revision !== (prior?.revision ?? null)) throw Object.assign(Error('Configuration changed. Reload before moving storage.'), { status: 409 });
      if (target === await location()) return;
      if (!prior) throw Object.assign(Error('Save a configuration before moving storage.'), { status: 409 });
      if (target === 'accessible') await access(accessibleDir);
      else await mkdir(dataDir, { recursive: true });
      const destination = path.join(roots[target], 'dashboard.json');
      // Preserve both the source and any previous destination before switching.
      const backup = path.join(dataDir, 'storage-backups', randomUUID());
      await mkdir(backup, { recursive: true });
      await atomic(path.join(backup, 'source.json'), prior);
      const old = await read(destination);
      if (old) await atomic(path.join(backup, 'destination.json'), old);
      await atomic(destination, prior);
      await atomic(pointer, { location: target });
    }
  };
}
