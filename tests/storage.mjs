import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStorage } from '../addon/storage.mjs';
import { validateConfig } from '../addon/server.mjs';

test('storage migration preserves source, backs up destinations, survives restart and rejects stale writes', async () => {
 const root = await mkdtemp(path.join(os.tmpdir(), 'kinetic-storage-'));
 const data = path.join(root, 'data'), accessible = path.join(root, 'config');
 await mkdir(data); await mkdir(accessible);
 try {
  let storage = createStorage(data, accessible, validateConfig);
  const saved = { revision: 'one', config: { house: [] } };
  await storage.save(saved);
  assert.equal((await storage.status()).location, 'private');
  await assert.rejects(storage.migrate('other', 'one'), e => e.status === 400);
  await assert.rejects(storage.migrate('accessible', 'stale'), e => e.status === 409);
  await storage.migrate('accessible', 'one');
  assert.deepEqual(JSON.parse(await readFile(path.join(data, 'dashboard.json'))), saved);
  storage = createStorage(data, accessible, validateConfig);
  assert.deepEqual(await storage.load(), saved);
  const next = { revision: 'two', config: { house: [], brand: { name: 'Changed' } } };
  await storage.save(next);
  await storage.migrate('private', 'two');
  assert.deepEqual(await storage.load(), next);
  assert.equal((await readdir(path.join(data, 'storage-backups'))).length, 2);
  await writeFile(path.join(data, 'dashboard.json'), '{broken');
  await assert.rejects(storage.load());
 } finally { await rm(root, { recursive: true, force: true }); }
});
test('missing accessible mount never silently changes active storage', async () => {
 const root = await mkdtemp(path.join(os.tmpdir(), 'kinetic-storage-'));
 try {
  const storage = createStorage(root, path.join(root, 'absent'), validateConfig);
  await storage.save({ revision: 'one', config: {} });
  await assert.rejects(storage.migrate('accessible', 'one'));
  assert.equal((await storage.status()).location, 'private');
 } finally { await rm(root, { recursive: true, force: true }); }
});
