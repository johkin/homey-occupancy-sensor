import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { URL } from 'node:url';
import { test } from 'node:test';
import { MINUTE, modes } from '../.homeybuild/src/config.js';

test('Homey wiring handles zone events, Flow arguments, virtual status, early Night and restart', async t => {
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
  let now = Date.UTC(2026, 0, 1, 20, 58);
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
  let subscriptionUnavailable = false;
  zones.connect = async () => {
    if (subscriptionUnavailable) throw new Error('Realtime unavailable');
    connected = true;
  };
  zones.disconnect = async () => { connected = false; };
  zones.isConnected = () => connected;
  let zone = { id: 'hall', name: 'Hall', active: true, activeLastUpdated: new Date(now).toISOString() };
  let peer;
  let snapshotCount = 0;
  zones.getZones = async options => {
    snapshotCount += 1;
    assert.deepEqual(options, { $cache: false, $socket: false });
    return { hall: zone, ...(peer && { peer }) };
  };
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
    app.log = () => {};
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
    assert.equal(device.has('mode_history_home'), false);
    assert.deepEqual(timeline, []);

    zoneUpdate(false);
    await setImmediate();
    assert.equal(device.get('occupancy_status'), 'unoccupied');
    assert.equal(device.has('mode_history_away'), false);
    assert.equal(device.get('house_mode'), 'Home');
    now += 2 * MINUTE;
    zoneUpdate(false);
    await setImmediate();
    assert.equal(device.get('house_mode'), 'Away');
    assert.equal(device.get('mode_history_away'), true);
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
    assert.equal(timeline.at(-1), 'Husläget ändrades till **Night** (läge valt via Flow).');
    assert.equal(fired.filter(event => event.id === 'no_activity').length, 1);
    assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);

    zoneUpdate(true);
    await setImmediate();
    assert.equal(tags.get('occupied'), true);
    assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
    await getCard('register_activity').run();
    assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
    now = Date.UTC(2026, 0, 2, 6);
    zoneUpdate(true);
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
    await t.test('keeps Home selected at 04:00 until the next night start, including after a restart', async () => {
      await startNight(['hall']);
      now = Date.UTC(2026, 0, 2, 4);
      zone = { ...zone, active: false, activeLastUpdated: new Date(now - 3 * MINUTE).toISOString() };
      app = await start();
      await getCard('set_mode').run({ mode: 'Home' });
      await app.onUninit();
      now += MINUTE;
      app = await start();
      assert.equal(await getCard('mode_is').run({ mode: 'Home' }), true);
      now = Date.UTC(2026, 0, 2, 22);
      zoneUpdate(false);
      await setImmediate();
      assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
      await app.onUninit();
    });

    await t.test('allows an explicit selection between any two modes at night with inactive zones', async () => {
      await startNight(['hall']);
      now = Date.UTC(2026, 0, 2, 4);
      zone = { ...zone, active: false, activeLastUpdated: new Date(now - 3 * MINUTE).toISOString() };
      app = await start();
      for (const previous of modes) {
        for (const mode of modes) {
          if (previous === mode) continue;
          await getCard('set_mode').run({ mode: previous });
          assert.equal(await getCard('mode_is').run({ mode: previous }), true);
          await getCard('set_mode').run({ mode });
          assert.equal(await getCard('mode_is').run({ mode }), true);
          const change = data.get('occupancyState').house.history.at(-1);
          assert.deepEqual(change, { previous, mode, at: now, reason: 'manual' });
        }
      }
      await app.onUninit();
    });

    await t.test('starts the Vacation timer in Away and retains it across restart', async st => {
      const hour = 60 * MINUTE;
      now = Date.UTC(2026, 0, 3, 10);
      data.delete('occupancyState');
      data.set('occupancyConfig', { zoneIds: ['hall'], awayMinutes: 120 });
      zone = { ...zone, active: false, activeLastUpdated: new Date(now).toISOString() };
      st.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        app = await start();
        now += 2 * hour;
        zoneUpdate(false);
        await setImmediate();
        const awayAt = now;
        assert.equal(await getCard('mode_is').run({ mode: 'Away' }), true);
        now = Date.UTC(2026, 0, 3, 22);
        zoneUpdate(false);
        await setImmediate();
        assert.equal(await getCard('mode_is').run({ mode: 'Away' }), true);
        await app.onUninit();

        now = awayAt + 24 * hour - MINUTE;
        app = await start();
        assert.equal(await getCard('mode_is').run({ mode: 'Away' }), true);
        now += MINUTE;
        st.mock.timers.tick(MINUTE);
        await setImmediate();
        assert.equal(await getCard('mode_is').run({ mode: 'Vacation' }), true);
        assert.equal(timeline.at(-1), 'Husläget ändrades till **Vacation** (tid i Borta).');

        now = Date.UTC(2026, 0, 4, 23);
        await getCard('set_mode').run({ mode: 'Away' });
        now += MINUTE;
        zoneUpdate(true);
        await setImmediate();
        assert.equal(await getCard('mode_is').run({ mode: 'Night' }), true);
      } finally {
        await app.onUninit();
      }
    });

    await t.test('uses zone events when subscribed and HTTP snapshots when disconnected', async st => {
      await app.onUninit();
      st.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        for (const realtime of [true, false]) {
          subscriptionUnavailable = !realtime;
          now = Date.UTC(2026, 0, 5, 10);
          data.delete('occupancyState');
          data.set('occupancyConfig', { zoneIds: ['hall', 'peer'], awayMinutes: 2 });
          zone = { ...zone, active: true, activeLastUpdated: new Date(now).toISOString() };
          peer = { id: 'peer', name: 'Peer', active: true, activeLastUpdated: new Date(now).toISOString() };
          app = await start();
          assert.equal(data.get('occupancyDiagnostics').realtime, realtime);
          assert.equal(data.get('occupancyState').occupancy.active, true);

          const snapshotsAtStart = snapshotCount;
          const finalInactiveAt = now + MINUTE + 1000;
          now += 1000;
          zone = { ...zone, active: false, activeLastUpdated: new Date(now).toISOString() };
          if (realtime) zones.emit('zone.update', zone);
          now += MINUTE - 1000;
          st.mock.timers.tick(MINUTE);
          await setImmediate();
          assert.equal(data.get('occupancyState').occupancy.active, true);

          now = finalInactiveAt;
          peer = { ...peer, active: false, activeLastUpdated: new Date(now).toISOString() };
          if (realtime) zones.emit('zone.update', peer);
          now += MINUTE - 1000;
          st.mock.timers.tick(MINUTE);
          await setImmediate();
          assert.equal(data.get('occupancyState').occupancy.active, false);
          assert.equal(data.get('occupancyState').occupancy.inactiveSince, finalInactiveAt);
          assert.equal(await getCard('mode_is').run({ mode: 'Home' }), true);

          now = finalInactiveAt + 2 * MINUTE;
          st.mock.timers.tick(MINUTE + 1000);
          await setImmediate();
          assert.equal(await getCard('mode_is').run({ mode: 'Away' }), true);
          if (realtime) {
            assert.equal(snapshotCount, snapshotsAtStart);
          } else {
            assert.ok(snapshotCount > snapshotsAtStart);
            const snapshotsBeforeReconnect = snapshotCount;
            now += MINUTE;
            zone = { ...zone, active: true, activeLastUpdated: new Date(now).toISOString() };
            subscriptionUnavailable = false;
            connected = true;
            st.mock.timers.tick(MINUTE);
            await setImmediate();
            assert.ok(snapshotCount > snapshotsBeforeReconnect);
            assert.equal(await getCard('mode_is').run({ mode: 'Home' }), true);
          }
          await app.onUninit();
        }
      } finally {
        subscriptionUnavailable = false;
        peer = undefined;
        await app.onUninit();
      }
    });

    await t.test('upgrades a paired device and keeps automatic mode evaluation after a selection', async () => {
      timeZone = 'Europe/Stockholm';
      now = Date.UTC(2026, 0, 5, 6);
      data.delete('occupancyState');
      zone = { ...zone, active: true, activeLastUpdated: new Date(now - MINUTE).toISOString() };
      app = await start();
      const manifest = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
      const driver = manifest.drivers.find(({ id }) => id === 'occupancy');
      const legacyCapabilities = ['mode_control', 'button.resume_automatic', 'last_mode_change', 'occupancy_history'];
      const createDevice = async (target, capabilities) => {
        // Homey resolves saved capabilities against the installed manifest before device initialization.
        for (const id of capabilities) {
          assert.ok(id === 'button.resume_automatic' || manifest.capabilities[id], `Invalid Capability: ${id}`);
        }
        const device = new Device();
        const values = new Map();
        const listeners = new Map();
        const added = [];
        const removed = [];
        device.homey = { app: target };
        device.hasCapability = id => capabilities.has(id);
        device.addCapability = async id => { added.push(id); capabilities.add(id); };
        device.removeCapability = async id => { removed.push(id); capabilities.delete(id); };
        device.registerCapabilityListener = (id, listener) => listeners.set(id, listener);
        device.getCapabilityValue = id => values.get(id);
        device.setCapabilityValue = async (id, value) => {
          assert.ok(capabilities.has(id), id);
          values.set(id, value);
        };
        await device.onInit();
        await setImmediate();
        return { device, values, listeners, added, removed };
      };
      for (const id of legacyCapabilities) assert.equal(driver.capabilities.includes(id), false);
      const capabilities = new Set(['house_mode', 'occupancy_status', ...legacyCapabilities]);
      let control = await createDevice(app, capabilities);
      assert.deepEqual(control.added, ['current_house_mode', ...modes.map(mode => `mode_history_${mode.toLowerCase()}`)]);
      assert.deepEqual(control.removed, legacyCapabilities);
      assert.equal(control.values.get('occupancy_status'), 'occupied');
      assert.equal(control.values.get('current_house_mode'), 'Hemma');
      assert.equal(control.listeners.has('current_house_mode'), false);
      const setMode = control.listeners.get('house_mode');
      await assert.rejects(() => setMode('invalid'), /Invalid home mode/);
      await setMode('Away');
      assert.equal(control.values.get('house_mode'), 'Away');
      assert.equal(control.values.get('current_house_mode'), 'Borta');
      assert.equal(control.values.get('mode_history_away'), true);
      assert.equal(fired.filter(event => event.id === 'mode_changed').at(-1)?.tokens.mode, 'Away');
      assert.equal(timeline.at(-1), 'Husläget ändrades till **Away** (läge valt via enheten).');
      zoneUpdate(true);
      await setImmediate();
      assert.equal(control.values.get('house_mode'), 'Away');
      zoneUpdate(false);
      now += 1;
      zoneUpdate(true);
      await setImmediate();
      assert.equal(control.values.get('house_mode'), 'Home');
      assert.equal(control.values.get('current_house_mode'), 'Hemma');
      const latestChange = data.get('occupancyState').house.history.at(-1);
      assert.deepEqual(latestChange, { previous: 'Away', mode: 'Home', at: now, reason: 'activity' });
      await control.listeners.get('house_mode')('Home');
      assert.deepEqual(data.get('occupancyState').house.history.at(-1), latestChange);
      assert.equal(control.values.get('mode_history_home'), true);
      await setMode('Away');
      assert.equal(control.values.get('mode_history_away'), false);
      await setMode('Home');
      assert.equal(control.values.get('mode_history_home'), false);
      const changeBeforeRestart = data.get('occupancyState').house.history.at(-1);
      await control.device.onUninit();
      await app.onUninit();
      app = await start();
      control = await createDevice(app, capabilities);
      assert.deepEqual(control.added, []);
      assert.deepEqual(control.removed, []);
      assert.equal(control.values.has('mode_history_home'), false);
      assert.deepEqual(data.get('occupancyState').house.history.at(-1), changeBeforeRestart);
      for (const mode of ['Night', 'Vacation', 'Away', 'Home']) {
        await control.listeners.get('house_mode')(mode);
        assert.equal(control.values.get('house_mode'), mode);
        assert.equal(data.get('occupancyState').house.history.at(-1)?.reason, 'manual-device');
      }
      await control.device.onUninit();
    });
  } finally {
    await app.onUninit();
  }
});
