import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { URL } from 'node:url';
import { test } from 'node:test';
import { MINUTE } from '../.homeybuild/src/config.js';

test('Homey wiring handles zone events, Flow arguments, virtual status, override and restart', async t => {
  const appRequire = createRequire(new URL('../.homeybuild/app.js', import.meta.url));
  const { HomeyAPI } = appRequire('homey-api');
  const mockSdk = new URL('./fixtures/homey.mjs', import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return specifier === 'homey' ? { url: mockSdk, format: 'module', shortCircuit: true }
        : next(specifier, context);
    },
  });
  const [{ default: App }, { default: Device }] = await Promise.all([
    import('../.homeybuild/app.js'), import('../.homeybuild/drivers/occupancy/device.js'),
  ]).finally(() => hooks.deregister());
  let now = Date.UTC(2026, 0, 1, 10);
  let timeZone = 'UTC';
  t.mock.method(Date, 'now', () => now);

  const data = new Map([['occupancyConfig', {
    zoneIds: ['hall'], awayMinutes: 2, nightMinutes: 2, vacationMinutes: 10,
  }]]);
  const settings = new EventEmitter();
  settings.get = key => data.get(key);
  settings.set = (key, value) => {
    data.set(key, JSON.parse(JSON.stringify(value)));
    settings.emit('set', key);
  };

  const zones = new EventEmitter();
  let connected = false;
  zones.connect = async () => { connected = true; };
  zones.disconnect = async () => { connected = false; };
  zones.isConnected = () => connected;
  let zone = { id: 'hall', name: 'Hall', active: true, activeLastUpdated: new Date(now).toISOString() };
  let peer;
  zones.getZones = async () => ({ hall: zone, ...(peer && { peer }) });
  function zoneUpdate(nextActive) {
    if (zone.active !== nextActive) zone = { ...zone, active: nextActive, activeLastUpdated: new Date(now).toISOString() };
    zones.emit('zone.update', zone);
  }
  t.mock.method(HomeyAPI, 'createAppAPI', async () => ({ zones, destroy: () => zones.removeAllListeners() }));

  const cards = new Map();
  const fired = [];
  const tags = new Map();
  const timeline = [];
  const errors = [];
  let notificationFails = false;
  const notifications = {
    createNotification: async ({ excerpt }) => {
      if (notificationFails) throw new Error('Timeline unavailable');
      timeline.push(excerpt);
    },
  };
  const strings = JSON.parse(readFileSync(new URL('../locales/sv.json', import.meta.url), 'utf8'));
  function translate(path, tags = {}) {
    const message = path.split('.').reduce((value, key) => value[key], strings);
    return message.replace(/__(\w+)__/g, (_, key) => tags[key]);
  }
  function getCard(id) {
    if (!cards.has(id)) {
      const card = new EventEmitter();
      card.registerRunListener = listener => { card.run = listener; };
      card.getArgumentValues = async () => id === 'no_activity' ? [{ minutes: 1 }, { minutes: 1 }] : [];
      card.trigger = async (tokens, state) => { fired.push({ id, tokens, state }); };
      cards.set(id, card);
    }
    return cards.get(id);
  }

  const flow = {
    getTriggerCard: getCard, getConditionCard: getCard, getActionCard: getCard,
    createToken: async key => ({ setValue: async value => tags.set(key, value) }),
  };
  async function start() {
    // Each new Homey app process gets fresh SDK subscriptions.
    settings.removeAllListeners('set');
    for (const card of cards.values()) card.removeAllListeners('update');
    const app = new App();
    app.error = (...args) => errors.push(args);
    app.homey = {
      settings, flow, notifications, __: translate,
      clock: { getTimezone: () => timeZone }, i18n: { getLanguage: () => 'sv' },
    };
    await app.onInit();
    await setImmediate();
    assert.deepEqual(errors, []);
    return app;
  }

  let app = await start();
  try {
    const device = new Map();
    app.attach({
      getCapabilityValue: key => device.get(key),
      setCapabilityValue: async (key, value) => device.set(key, value),
    });
    await setImmediate();
    assert.equal(device.get('occupancy_status'), 'occupied');
    assert.equal(device.get('last_mode_change'), 'Inga lägesbyten ännu');
    assert.deepEqual(timeline, []);

    zoneUpdate(false);
    await setImmediate();
    assert.equal(device.get('occupancy_status'), 'unoccupied');
    assert.equal(device.get('house_mode'), 'Home');
    now += 2 * MINUTE;
    zoneUpdate(false);
    await setImmediate();
    assert.equal(device.get('house_mode'), 'Away');
    assert.deepEqual(timeline, ['Husläget ändrades till **Away** (inaktivitet dagtid).']);
    assert.equal(tags.get('previous_mode'), 'Home');
    assert.equal(fired.filter(event => event.id === 'no_activity').length, 1);
    assert.deepEqual(fired.find(event => event.id === 'no_activity')?.state, { minutes: 1 });
    assert.equal(await getCard('no_activity').run({ minutes: 3 }, { minutes: 1 }), false);
    assert.equal(await getCard('mode_changed_to').run({ mode: 'Away' }, { mode: 'Away' }), true);

    await getCard('set_mode').run({ mode: 'Night' });
    await getCard('set_mode').run({ mode: 'Night' });
    await app.onUninit();
    app = await start();
    assert.equal(timeline.length, 2);
    assert.equal(timeline.at(-1), 'Husläget ändrades till **Night** (manuell överstyrning via Flow).');
    assert.equal(fired.filter(event => event.id === 'no_activity').length, 1);
    assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);

    zoneUpdate(true);
    await setImmediate();
    assert.equal(tags.get('occupied'), true);
    assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
    await getCard('resume_automatic').run();
    await setImmediate();
    assert.equal(await getCard('mode_is').run({ mode: 'Home' }), true);
    assert.equal(timeline.at(-1), 'Husläget ändrades till **Home** (zonaktivitet).');

    zoneUpdate(false);
    await setImmediate();
    now += MINUTE / 2;
    await getCard('register_activity').run();
    await setImmediate();
    assert.equal(data.get('occupancyState').occupancy.inactiveSince, now);
    assert.equal(fired.at(-1)?.id, 'occupancy_detected');
    assert.equal(timeline.length, 3);

    now += 2 * MINUTE;
    zoneUpdate(false);
    await setImmediate();
    await getCard('register_activity').run();
    assert.equal(timeline.at(-1), 'Husläget ändrades till **Home** (aktivitet registrerad via Flow).');

    assert.deepEqual(errors, []);
    notificationFails = true;
    await getCard('set_mode').run({ mode: 'Vacation' });
    await setImmediate();
    assert.equal(errors[0]?.[0], 'Could not write home mode change to Timeline');
    assert.equal(await getCard('mode_is').run({ mode: 'Vacation' }), true);
    assert.equal(fired.filter(event => event.id === 'mode_changed').at(-1)?.tokens.mode, 'Vacation');
    errors.length = 0;
    notificationFails = false;

    async function startNight(zoneIds, startAt = Date.UTC(2026, 0, 1, 23)) {
      await app.onUninit();
      now = startAt;
      data.delete('occupancyState');
      data.set('occupancyConfig', { zoneIds, nightMinutes: 2, nightActivityMinutes: 5 });
      zone = { ...zone, active: false, activeLastUpdated: new Date(now).toISOString() };
      peer = zoneIds.includes('peer')
        ? { id: 'peer', name: 'Peer', active: false, activeLastUpdated: new Date(now).toISOString() }
        : undefined;
      app = await start();
      now += 2 * MINUTE;
      zoneUpdate(false);
      await setImmediate();
      assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
      zoneUpdate(true);
      await setImmediate();
      const started = now;
      await app.onUninit();
      return started;
    }

    await t.test('a single zone cycling during downtime restarts the Night activity clock', async () => {
      const firstStart = await startNight(['hall']);
      now = firstStart + 6 * MINUTE;
      zoneUpdate(false);
      now += MINUTE;
      zoneUpdate(true);
      const restarted = now;
      now += MINUTE;
      app = await start();
      assert.equal(data.get('occupancyState').occupancy.activeSince, restarted);
      assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
      now = Date.UTC(2026, 0, 2, 6);
      zoneUpdate(true);
      await setImmediate();
      assert.equal(await getCard('mode_is').run({ mode: 'Home' }), true);
    });

    await t.test('an overlapping handoff during downtime preserves the activity clock', async () => {
      const firstStart = await startNight(['hall', 'peer']);
      now = firstStart + 4 * MINUTE;
      peer = { ...peer, active: true, activeLastUpdated: new Date(now).toISOString() };
      now += MINUTE;
      zoneUpdate(false);
      now += MINUTE;
      app = await start();
      assert.equal(data.get('occupancyState').occupancy.activeSince, firstStart);
      assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
    });

    await t.test('a peer that stays active after a live handoff preserves the activity clock', async () => {
      const firstStart = await startNight(['hall', 'peer']);
      app = await start();
      now = firstStart + 2 * MINUTE;
      peer = { ...peer, active: true, activeLastUpdated: new Date(now).toISOString() };
      zones.emit('zone.update', peer);
      await setImmediate();
      now += MINUTE;
      zoneUpdate(false);
      await setImmediate();
      await app.onUninit();
      now = firstStart + 5 * MINUTE;
      app = await start();
      assert.equal(data.get('occupancyState').occupancy.activeSince, firstStart);
      assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
    });
    await t.test('morning scheduler wakes Night with an active zone and no new zone event', async st => {
      await app.onUninit();
      st.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        await startNight(['hall'], Date.UTC(2026, 0, 2, 5, 40));
        now = Date.UTC(2026, 0, 2, 5, 59);
        app = await start();
        assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
        now = Date.UTC(2026, 0, 2, 6);
        st.mock.timers.tick(MINUTE);
        await setImmediate();
        assert.equal(await getCard('mode_is').run({ mode: 'Home' }), true);
      } finally {
        await app.onUninit();
      }
    });
    await t.test('upgrades a paired device with a manual picker and automatic resume', async () => {
      timeZone = 'Europe/Stockholm';
      app = await start();
      const createDevice = async (target, capabilities) => {
        const device = new Device();
        const values = new Map();
        const listeners = new Map();
        const added = [];
        device.homey = { app: target };
        device.hasCapability = id => capabilities.has(id);
        device.addCapability = async id => { added.push(id); capabilities.add(id); };
        device.registerCapabilityListener = (id, listener) => listeners.set(id, listener);
        device.getCapabilityValue = id => values.get(id);
        device.setCapabilityValue = async (id, value) => {
          assert.ok(capabilities.has(id), id);
          values.set(id, value);
        };
        await device.onInit();
        await setImmediate();
        return { device, values, listeners, added };
      };
      const capabilities = new Set(['house_mode', 'occupancy_status']);
      let control = await createDevice(app, capabilities);
      assert.deepEqual(control.added, ['mode_control', 'button.resume_automatic', 'last_mode_change']);
      assert.equal(control.values.get('mode_control'), 'automatic');
      assert.equal(control.values.get('occupancy_status'), 'occupied');
      const setMode = control.listeners.get('house_mode');
      await assert.rejects(() => setMode('invalid'), /Invalid home mode/);
      await setMode('Away');
      assert.equal(control.values.get('house_mode'), 'Away');
      assert.equal(control.values.get('mode_control'), 'manual');
      const lastChange = control.values.get('last_mode_change');
      assert.match(lastChange, /^Hemma → Borta · .*07:00 · manuell överstyrning via enheten$/u);
      assert.equal(fired.filter(event => event.id === 'mode_changed').at(-1)?.tokens.mode, 'Away');
      assert.equal(timeline.at(-1), 'Husläget ändrades till **Away** (manuell överstyrning via enheten).');
      await control.device.onUninit();
      await app.onUninit();
      app = await start();
      control = await createDevice(app, capabilities);
      assert.deepEqual(control.added, []);
      assert.equal(control.values.get('last_mode_change'), lastChange);
      assert.equal(control.values.get('mode_control'), 'manual');
      assert.equal(control.values.get('house_mode'), 'Away');
      await control.listeners.get('button.resume_automatic')();
      assert.equal(control.values.get('mode_control'), 'automatic');
      assert.equal(control.values.get('house_mode'), 'Home');
      const resumedChange = control.values.get('last_mode_change');
      assert.match(resumedChange, /^Borta → Hemma · .*07:00 · zonaktivitet$/u);
      const eventCount = data.get('occupancyState').house.history.length;
      await control.listeners.get('house_mode')('Home');
      assert.equal(control.values.get('mode_control'), 'manual');
      await control.listeners.get('button.resume_automatic')();
      assert.equal(control.values.get('mode_control'), 'automatic');
      assert.equal(control.values.get('last_mode_change'), resumedChange);
      assert.equal(data.get('occupancyState').house.history.length, eventCount);
      await control.device.onUninit();
    });
  } finally {
    await app.onUninit();
  }
});
