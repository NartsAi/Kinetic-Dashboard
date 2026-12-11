import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../addon/server.mjs';
const dir = await mkdtemp(path.join(os.tmpdir(), 'kinetic-browser-'));
const prefix = '/api/hassio_ingress/browser-test';
const homeAssistantDir = path.join(dir, 'homeassistant'); await mkdir(homeAssistantDir);
const inventory = { areas: [{ area_id: 'living', name: 'Living room' }], devices: [{ id: 'lamp', area_id: 'living' }],
  entities: [{ entity_id: 'light.living', device_id: 'lamp' }], states: [{ entity_id: 'light.living', state: 'off', attributes: { friendly_name: 'Living lamp' } }, { entity_id: 'sensor.my_car_fuel', state: '67', attributes: { friendly_name: 'Car fuel' } }] };
inventory.devices.push({ id: 't6', model: 'Purobot Ultra With Camera (T6)' });
const lastVisit = new Date(Date.now() - 3600000).toISOString();
const earlierVisit = new Date(Date.now() - 7200000).toISOString();
for (const [entity_id, translation_key, state, attributes = {}] of [
  ['sensor.box_state', 'litter_state', 'idle'],
  ['binary_sensor.box_occupied', 'toilet_occupied', 'off'],
  ['button.renamed_scoop', 'start_scoop', 'unknown'],
  ['button.box_pause', 'action_pause', 'unavailable'],
  ['button.box_continue', 'action_continue', 'unavailable'],
  ['switch.box_privacy', 'privacy_mode', 'off'],
  ['number.box_delay', 'cleaning_delay', '20', { min: 0, max: 60, step: 1, unit_of_measurement: 'min' }],
  ['sensor.box_cat', 'last_used_by', 'Charlie'],
  ['image.box_toileting', 'last_toileting_event', lastVisit],
]) {
  inventory.entities.push({ entity_id, device_id: 't6', platform: 'petkit', translation_key });
  inventory.states.push({ entity_id, state, attributes });
}
const result = { 'auth/current_user': { is_admin: true }, 'config/area_registry/list': inventory.areas, 'config/device_registry/list': inventory.devices, 'config/entity_registry/list': inventory.entities, get_states: inventory.states };
inventory.states.push(...['front', 'tablet'].map(id => ({ entity_id: 'camera.' + id, state: 'idle', attributes: { friendly_name: id } })));
inventory.states.push(...['living', 'office'].map(id => ({ entity_id: 'climate.' + id, state: 'heat', attributes: { friendly_name: id, current_temperature: 21, temperature: 20, min_temp: 10, max_temp: 30, hvac_modes: ['off', 'heat', 'cool'] } })));
const accessibleDir = path.join(dir, 'accessible'); await mkdir(accessibleDir);
const server = createServer({ dataDir: dir, accessibleDir, homeAssistantDir, staticDir: path.resolve('addon'), trustedPeer: '127.0.0.1', requestHA: async (_, commands) => commands.map(c => result[c.type]) });
// Simulate Supervisor stripping the prefix and adding the trusted header.
server.prependListener('request', req => { req.url = req.url.replace(prefix, '') || '/'; req.headers['x-ingress-path'] = prefix; });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const page = await browser.newPage({ viewport }); const errors = [], services = [];
    let dashboardSocket;
    page.on('pageerror', e => errors.push(e.stack));
    await page.addInitScript(() => localStorage.setItem('hassTokens', JSON.stringify({ hassUrl: location.origin, refresh_token: 'test-session', access_token: 'admin', expires: Date.now() + 3600000, clientId: location.origin + '/' })));
    await page.route('**/auth/token', route => route.fulfill({ json: { access_token: 'admin' } }));
    await page.routeWebSocket('**/api/websocket', socket => {
      socket.send(JSON.stringify({ type: 'auth_required' }));
      socket.onMessage(raw => {
        const m = JSON.parse(raw);
        if (m.type === 'auth') return socket.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.10.0' }));
        if (m.type === 'get_states') dashboardSocket = socket;
        if (m.type === 'call_service') services.push(m);
        const result = m.type === 'history/history_during_period' && m.entity_ids.includes('image.box_toileting')
          ? { 'image.box_toileting': [{ s: lastVisit }, { s: earlierVisit }, { s: lastVisit }, { s: 'unknown' }] }
          : m.type === 'get_states' ? inventory.states : m.type === 'auth/current_user' ? { id: 'test', name: 'Test admin', is_admin: true } : null;
        socket.send(JSON.stringify({ type: 'result', id: m.id, success: true, result }));
      });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}${prefix}/setup.html`);
    await page.locator('#areas').waitFor({ state: 'visible' });
    await page.locator('#name').fill('Our home');
    await page.locator('#generate').click();
    const generated = JSON.parse(await page.locator('#config').inputValue());
    assert.deepEqual(generated.house[0].lights, ['light.living']);
    assert.equal(generated.brand.name, 'Our home');
    await page.locator('#vehicle-enabled').check();
    await page.locator('#vehicle-name').fill('Family car');
    await page.locator('#vehicle-appearance').selectOption('ranger-xlt');
    await page.locator('#vehicle-color').evaluate(el => { el.value = '#2266aa'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#vehicle-fuel_level').fill('sensor.my_car_fuel');
    await page.locator('#manager summary').filter({ hasText: 'Cameras shown on Home and Security' }).click();
    await page.locator('input[data-camera-page="cameras"][data-camera-id="camera.tablet"]').uncheck();
    await page.locator('#manager summary').filter({ hasText: 'Entities by type' }).click();
    await page.locator('#manager summary').filter({ hasText: /^Climate / }).click();
    await page.locator('input[data-entity-id="climate.office"]').uncheck();
    await page.getByText('Pets · PETKIT Purobot Ultra', { exact: true }).click();
    await page.locator('#pets-device').selectOption('t6');
    await page.locator('#pets-suggest').click();
    assert.equal(await page.locator('#pets-scoop').inputValue(), 'button.renamed_scoop');
    await page.locator('#apply-features').click();
    assert.equal(JSON.parse(await page.locator('#config').inputValue()).vehicle.entities.fuel_level, 'sensor.my_car_fuel');
    assert.deepEqual(JSON.parse(await page.locator('#config').inputValue()).cameras.map(c => c.id), ['camera.front']);
    assert.equal(JSON.parse(await page.locator('#config').inputValue()).security.length, 2);
    await page.locator('#generate').click();
    assert.deepEqual(JSON.parse(await page.locator('#config').inputValue()).cameras.map(c => c.id), ['camera.front']);
    await page.locator('#save').click();
    await page.waitForURL('**/dash.html');
    await page.waitForTimeout(1200);
    assert.ok(!errors.length, errors.join('\n'));
    assert.equal(await page.locator('#st').textContent(), 'LIVE');
    await page.evaluate(() => { location.hash = '#vehicle'; });
    await page.locator('#vehicle .vring b').waitFor();
    assert.match(await page.locator('#vehicle .vring b').textContent(), /67/);
    assert.equal(await page.locator('#vehicle .ranger-art stop').first().getAttribute('stop-color'), '#2266aa');
    assert.equal(await page.evaluate(() => CONFIG.rooms.some(r => r.id === 'climate.office') || !!states['climate.office']), false);
    assert.equal(await page.evaluate(() => REL.vehicle.test('sensor.my_car_fuel')), true);
    assert.match(await page.evaluate(() => { const v = CONFIG.vehicle; CONFIG.vehicle = null; drawVehicle(); const text = document.querySelector('#vehicle').textContent; CONFIG.vehicle = v; drawVehicle(); return text; }), /Set up your vehicle/);
    await page.evaluate(() => { location.hash = '#pets'; });
    await page.locator('#pets .pet-status').getByText('Idle', { exact: true }).waitFor();
    await page.locator('#pets .pet-history li').nth(1).waitFor();
    assert.equal(await page.locator('#pets .pet-history li').count(), 2);
    assert.match(await page.locator('#pets .pet-history').textContent(), /Charlie/);
    assert.equal(await page.locator('[data-pet-action=pause]').isDisabled(), true);
    assert.equal(await page.locator('[data-pet-action=resume]').isDisabled(), true);
    await page.locator('[data-pet-action=scoop]').click();
    await page.getByText('Request accepted by Home Assistant.', { exact: true }).waitFor();
    assert.equal(services.at(-1).service, 'press');
    assert.deepEqual(services.at(-1).target, { entity_id: 'button.renamed_scoop' });
    const update = (entity_id, state) => dashboardSocket.send(JSON.stringify({
      type: 'event', id: 999, event: { event_type: 'state_changed', time_fired: new Date().toISOString(),
        data: { new_state: { entity_id, state, attributes: {} } } },
    }));
    update('binary_sensor.box_occupied', 'on');
    await page.getByText('Occupied', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-pet-action=scoop]').isDisabled(), true);
    update('binary_sensor.box_occupied', 'off');
    update('sensor.box_state', 'cleaning');
    update('button.box_pause', 'unknown');
    await page.locator('[data-pet-action=pause]').click();
    await page.getByText('Request accepted by Home Assistant.', { exact: true }).waitFor();
    assert.equal(services.at(-1).target.entity_id, 'button.box_pause');
    update('sensor.box_state', 'cleaning_paused');
    update('button.box_pause', 'unavailable');
    update('button.box_continue', 'unknown');
    await page.locator('[data-pet-action=resume]').click();
    await page.getByText('Request accepted by Home Assistant.', { exact: true }).waitFor();
    assert.equal(services.at(-1).target.entity_id, 'button.box_continue');
    await page.locator('#pets summary').click();
    await page.locator('#pet-delay').fill('25');
    await page.getByRole('button', { name: 'Set', exact: true }).click();
    await page.getByText('Request accepted by Home Assistant.', { exact: true }).waitFor();
    assert.equal(services.at(-1).service, 'set_value');
    assert.deepEqual(services.at(-1).service_data, { value: 25 });
    assert.equal(await page.locator('#pets').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.ok(!errors.length, errors.join('\n'));
    await page.locator('#navset').evaluate(el => el.click());
    await page.waitForURL('**/setup.html');
    await page.locator('#areas').waitFor({ state: 'visible' });
    assert.equal(JSON.parse(await page.locator('#config').inputValue()).brand.name, 'Our home');
    await page.locator('#manager summary').filter({ hasText: 'Entities by type' }).click();
    await page.locator('#manager summary').filter({ hasText: /^Climate / }).click();
    await page.locator('input[data-entity-id="climate.office"]').check();
    await page.locator('#apply-features').click();
    assert.ok(!JSON.parse(await page.locator('#config').inputValue()).disabledEntities.includes('climate.office'));
    await page.locator('#storage-view').click();
    await page.waitForFunction(() => document.getElementById('storage-json').value.includes('"revision"'));
    const exported = JSON.parse(await page.locator('#storage-json').inputValue());
    assert.equal(exported.config.brand.name, 'Our home');
    await page.locator('#storage-location').selectOption('accessible');
    await page.locator('#storage-move').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Storage location updated.'));
    assert.match(await page.locator('#storage-info').textContent(), /accessible/);
    await page.reload();
    await page.locator('#areas').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#storage-location').inputValue(), 'accessible');
    await page.locator('#storage-import').setInputFiles({ name: 'restore.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Imported into editor.'));
    assert.equal(JSON.parse(await page.locator('#config').inputValue()).brand.name, 'Our home');
    await page.locator('#publish').click();
    await page.locator('#tablet-result').waitFor({ state: 'visible' });
    assert.match(await page.locator('#tablet-yaml').inputValue(), /\/local\/kinetic\/dash.html/);
    assert.match(await page.locator('#storage-info').textContent(), /matches saved configuration/);
    await page.close();
  }
  console.log('Add-on browser tests passed: phone/tablet wizard, save, dashboard boot and persisted configuration');
} finally { await browser.close(); await new Promise(r => server.close(r)); await rm(dir, { recursive: true, force: true }); }
