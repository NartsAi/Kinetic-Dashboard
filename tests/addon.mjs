import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer, validateConfig, haRequest } from '../addon/server.mjs';
import { discover } from '../addon/discovery.mjs';
import { discoverPetMapping } from '../addon/petkit.mjs';
import { diagnostics } from '../addon/config-manager.mjs';
import { publishDashboard } from '../addon/publish.mjs';
import { entityReferences, updateEntityEnabled } from '../addon/entity-groups.mjs';
import vm from 'node:vm';

test('entity toggles retain mappings, add new climate by inherited area and filter runtime references', async () => {
  const config = { rooms: [{ id: 'climate.living', name: 'Living', main: true }], house: [{ id: 'living', name: 'Living', climate: ['climate.living'] }], weather: 'weather.home', disabledEntities: [] };
  const inventory = { states: [{ entity_id: 'climate.office', attributes: { friendly_name: 'Office' } }], entities: [{ entity_id: 'climate.office', device_id: 'dev' }], devices: [{ id: 'dev', area_id: 'office' }], areas: [{ area_id: 'office', name: 'Office' }] };
  updateEntityEnabled(config, 'climate.living', false, inventory);
  assert.equal(config.rooms[0].id, 'climate.living');
  updateEntityEnabled(config, 'climate.office', true, inventory);
  assert.equal(config.rooms.length, 2); assert.deepEqual(config.house.find(r => r.id === 'office').climate, ['climate.office']);
  assert.ok(entityReferences(config).has('climate.office'));
  const ctx = {}; vm.createContext(ctx); vm.runInContext(await readFile('src/js/core/00-entity-config.js', 'utf8'), ctx);
  const filtered = ctx.kineticFilterDisabledEntities(config);
  assert.deepEqual(Array.from(filtered.rooms, r => r.id), ['climate.office']);
  assert.equal(filtered.house[0].climate.length, 0); assert.equal(config.house[0].climate.length, 1);
  updateEntityEnabled(config, 'climate.living', true, inventory);
  assert.equal(config.disabledEntities.length, 0); assert.equal(config.rooms.length, 2);
});

test('feature diagnostics explain missing vehicle, hidden pages and broken entity mappings', () => {
  const inventory = { states: [{ entity_id: 'sensor.fuel', state: 'unavailable' }] };
  assert.ok(diagnostics({}, inventory).some(s => s.includes('no configuration')));
  const issues = diagnostics({ pages: ['home'], vehicle: { entities: { fuel_level: 'sensor.fuel', odometer: 'sensor.deleted' } } }, inventory);
  assert.ok(issues.some(s => s.includes('hidden')));
  assert.ok(issues.some(s => s.includes('sensor.fuel: unavailable')));
  assert.ok(issues.some(s => s.includes('sensor.deleted: not found')));
});

test('discovery respects overrides, disabled entities and device inheritance', () => {
  const inventory = { areas: [{ area_id: 'a', name: 'Kitchen' }, { area_id: 'b', name: 'Bedroom' }],
    devices: [{ id: 'd', area_id: 'a' }], entities: [
      { entity_id: 'light.kitchen', device_id: 'd' }, { entity_id: 'light.override', device_id: 'd', area_id: 'b' },
      { entity_id: 'light.disabled', device_id: 'd', disabled_by: 'user' }, { entity_id: 'sensor.temp', device_id: 'd' },
      { entity_id: 'binary_sensor.motion', device_id: 'd' }],
    states: ['light.kitchen', 'light.override', 'light.disabled', 'sensor.temp', 'binary_sensor.motion', 'camera.unassigned'].map(entity_id => ({ entity_id, attributes: { device_class: entity_id === 'sensor.temp' ? 'temperature' : 'motion' } })) };
  const config = discover(inventory, ['a']);
  assert.deepEqual(config.house[0].lights, ['light.kitchen']);
  assert.equal(config.house[0].temp, 'sensor.temp');
  assert.deepEqual(config.house[0].occ, ['binary_sensor.motion']);
  assert.equal(config.cameras[0].id, 'camera.unassigned');
  assert.deepEqual(discover(inventory, ['b']).house[0].lights, ['light.override']);
});

test('PETKIT discovery uses exact registered entities on the selected device', () => {
  const entities = [
    { entity_id: 'button.renamed_scoop', translation_key: 'start_scoop' },
    { entity_id: 'switch.custom_privacy', original_name: 'Privacy mode' },
    { entity_id: 'switch.power', translation_key: 'power', device_id: 'other' },
    { entity_id: 'switch.camera', translation_key: 'camera' },
    { entity_id: 'light.disabled', translation_key: 'light', disabled_by: 'user' },
    { entity_id: 'binary_sensor.light', translation_key: 'light' },
  ].map(e => ({ platform: 'petkit', device_id: 't6', ...e }));
  assert.deepEqual(discoverPetMapping({ entities, states: entities }, 't6'), {
    scoop: 'button.renamed_scoop', privacy: 'switch.custom_privacy',
  });
  assert.throws(() => validateConfig({ pets: { entities: { scoop: 'switch.power' } } }), /requires a button/);
});

test('configuration rejects credentials and prototype pollution', () => {
  for (const config of [null, [], { token: 'secret' }, { nested: { refresh_token: 'secret' } }, JSON.parse('{"__proto__":{}}'), { rooms: {} }])
    assert.throws(() => validateConfig(config));
  assert.equal(validateConfig({ house: [], tariff: { daily: 2 } }).tariff.daily, 2);
});

test('Ingress, admin authorization, routing, revisions and restart persistence', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kinetic-test-'));
  const homeAssistantDir = path.join(dir, 'ha'); await mkdir(homeAssistantDir);
  const options = { dataDir: dir, homeAssistantDir, staticDir: path.resolve('addon'), trustedPeer: '127.0.0.1',
    requestHA: async (token, commands) => {
      if (token === 'invalid') throw Object.assign(Error('Invalid token'), { status: 401 });
      return commands.map(c => c.type === 'auth/current_user' ? { is_admin: token === 'admin' } : []);
    } };
  let server;
  const start = async (extra = {}) => { server = createServer({ ...options, ...extra }); await new Promise(r => server.listen(0, '127.0.0.1', r)); return 'http://127.0.0.1:' + server.address().port; };
  const stop = () => new Promise(r => server.close(r));
  let url = await start();
  const base = '/api/hassio_ingress/test-token';
  const request = (route, method = 'GET', body, token = 'admin', extra = {}) => fetch(url + route, { method, redirect: 'manual', headers: { 'X-Ingress-Path': base, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    assert.equal((await request('/')).headers.get('location'), base + '/setup.html');
    assert.equal((await request('/api/config', 'GET', undefined, 'invalid')).status, 401);
    assert.equal((await request('/api/config', 'GET', undefined, 'regular')).status, 403);
    assert.equal((await request('/api/storage', 'GET', undefined, 'regular')).status, 403);
    assert.equal((await request('/api/storage', 'PUT', { location: 'accessible', revision: null }, 'regular')).status, 403);
    assert.equal((await request('/api/publish', 'POST', undefined, 'regular')).status, 403);
    assert.equal((await request('/api/publish', 'POST')).status, 409);
    assert.equal((await request('/api/config', 'PUT', {}, 'admin', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await request('/api/config', 'PUT', { revision: null, config: { token: 'secret' } })).status, 400);
    assert.equal((await request('/api/config', 'PUT', null)).status, 400);
    assert.equal((await request('/api/config', 'PUT', { revision: null, config: { name: 'x'.repeat(524288) } })).status, 413);
    const config = { house: [], brand: { name: 'Test home' }, tariff: { daily: 2 }, pets: { name: 'Purobot Ultra', entities: { status: 'sensor.box_state', scoop: 'button.box_scoop' } } };
    const saved = await (await request('/api/config', 'PUT', { revision: null, config })).json();
    assert.ok(saved.revision);
    const publication = await (await request('/api/publish', 'POST')).json();
    assert.equal(publication.url, '/local/kinetic/dash.html');
    assert.match(publication.dashboard_yaml, /type: panel/);
    const exportedConfig = await readFile(path.join(homeAssistantDir, 'www/kinetic/config.js'), 'utf8');
    assert.match(exportedConfig, /"token":""/); assert.doesNotMatch(exportedConfig, /Bearer|admin|SUPERVISOR|hassio_ingress/);
    assert.equal(await readFile(path.join(homeAssistantDir, 'www/kinetic/dash.html'), 'utf8'), await readFile('addon/dash.html', 'utf8'));
    assert.equal((await request('/api/publish', 'POST')).status, 200);
    assert.equal((await request('/api/config', 'PUT', { revision: null, config })).status, 409);
    assert.equal((await request('/')).headers.get('location'), base + '/dash.html');
    const script = await (await request('/config.js')).text();
    const evaluateConfig = source => {
      const context = { window: {}, location: { origin: url } };
      vm.runInNewContext(source, context);
      return JSON.parse(JSON.stringify(context.window.DASH_CONFIG));
    };
    assert.deepEqual(evaluateConfig(script).pets, config.pets);
    assert.deepEqual(evaluateConfig(exportedConfig).pets, config.pets);
    assert.match(script, /location.origin/); assert.match(script, /setup.html/); assert.doesNotMatch(script, /Bearer|SUPERVISOR/);
    assert.equal((await request('/api/discovery')).status, 200);
    assert.equal((await request('/server.mjs')).status, 404);
    assert.equal((await request('/setup.html')).status, 200);
    const image = await request('/ranger-xlt.png');
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile('addon/ranger-xlt.png'));
    assert.deepEqual(await readFile(path.join(homeAssistantDir, 'www/kinetic/ranger-xlt.png')), await readFile('addon/ranger-xlt.png'));
    await stop(); url = await start();
    assert.deepEqual((await (await request('/api/config')).json()).config, config);
    await stop(); url = await start({ trustedPeer: '172.30.32.2' });
    assert.equal((await request('/api/config', 'GET', undefined, 'admin', { 'X-Forwarded-For': '172.30.32.2' })).status, 403);
  } finally { await stop(); await rm(dir, { recursive: true, force: true }); }
});

test('publisher refuses missing HA mounts and existing unmanaged folders', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kinetic-publish-'));
  try {
    await assert.rejects(publishDashboard({ config: {}, staticDir: 'addon', homeAssistantDir: path.join(dir, 'missing') }), e => e.status === 503);
    await mkdir(path.join(dir, 'www/kinetic'), { recursive: true });
    await writeFile(path.join(dir, 'www/kinetic/config.js'), 'keep me');
    await assert.rejects(publishDashboard({ config: {}, staticDir: 'addon', homeAssistantDir: dir }), e => e.status === 409);
    assert.equal(await readFile(path.join(dir, 'www/kinetic/config.js'), 'utf8'), 'keep me');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('HA websocket authenticates as the user and propagates permission failures', async () => {
  const Original = globalThis.WebSocket;
  class FakeWS {
    constructor() { queueMicrotask(() => this.onmessage({ data: JSON.stringify({ type: 'auth_required' }) })); }
    send(raw) { const m = JSON.parse(raw); queueMicrotask(() => {
      const result = m.type === 'auth' ? { type: m.access_token === 'bad' ? 'auth_invalid' : 'auth_ok' } : { type: 'result', id: m.id, success: m.type !== 'denied', result: { name: 'User' } };
      this.onmessage({ data: JSON.stringify(result) });
    }); }
    close() {}
  }
  globalThis.WebSocket = FakeWS;
  try {
    assert.deepEqual(await haRequest('user-token', [{ type: 'auth/current_user' }]), [{ name: 'User' }]);
    await assert.rejects(haRequest('bad', [{ type: 'auth/current_user' }]), e => e.status === 401);
    await assert.rejects(haRequest('user-token', [{ type: 'denied' }]), e => e.status === 403);
  } finally { globalThis.WebSocket = Original; }
});
