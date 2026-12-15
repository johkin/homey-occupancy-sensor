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
  const { default: App } = await import('../.homeybuild/app.js').finally(() => hooks.deregister());
  let now = Date.UTC(2026, 0, 1, 10);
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
  zones.getZones = async () => ({ hall: zone });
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
    const app = new App();
    app.error = (...args) => errors.push(args);
    app.homey = { settings, flow, notifications, __: translate, clock: { getTimezone: () => 'UTC' } };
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
  } finally {
    await app.onUninit();
  }
});
