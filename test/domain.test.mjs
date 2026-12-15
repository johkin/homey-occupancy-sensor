import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, isNight, MINUTE, nextMorning, parseConfig } from '../.homeybuild/src/config.js';
import { evaluate, change } from '../.homeybuild/src/mode.js';
import { initialOccupancy, observe } from '../.homeybuild/src/occupancy.js';
import { combineZones, readZone, zonePath } from '../.homeybuild/src/zone-manager.js';
import { SettingsStore } from '../.homeybuild/src/settings-store.js';

const home = { mode: 'Home', nightSetAt: null, history: [] };
const inactive = { ...initialOccupancy, active: false, inactiveSince: 0 };
const active = { ...initialOccupancy, active: true, activeSince: 0 };

test('validates settings and allows a night period on either side of midnight', () => {
  const config = parseConfig({ ...defaults, zoneIds: ['b', 'a', 'b'] });
  assert.deepEqual(config.zoneIds, ['a', 'b']);
  assert.equal(isNight('22:00', config), true);
  assert.equal(isNight('02:00', config), true);
  assert.equal(isNight('06:00', config), false);
  assert.equal(isNight('12:00', { ...config, nightStart: '11:00', nightEnd: '13:00' }), true);
  assert.throws(() => parseConfig({ nightStart: '25:00' }));
  assert.throws(() => parseConfig({ nightStart: '06:00' }));
  assert.throws(() => parseConfig({ awayMinutes: 0 }));
  assert.throws(() => parseConfig({ zoneIds: [null] }));
});

test('one selected active zone is enough, all selected zones must be known to establish inactivity', () => {
  const zones = new Map([
    ['a', { active: false, changedAt: 5 }],
    ['b', { active: true, changedAt: 7 }],
    ['c', { active: true, changedAt: 9 }],
  ]);
  assert.deepEqual(combineZones(zones, ['a', 'b'], 10, 10), { active: true, changedAt: 7 });
  assert.deepEqual(combineZones(zones, ['a', 'b', 'c'], 10, 10), { active: true, changedAt: 7 });
  assert.equal(combineZones(zones, ['b', 'missing'], 10, 10).active, true);
  assert.equal(combineZones(zones, ['a', 'missing'], 10, 10).active, null);
  assert.equal(combineZones(zones, [], 10, 10).active, null);
  zones.set('b', { active: false, changedAt: 12 });
  assert.deepEqual(combineZones(zones, ['a', 'b'], 15, 15), { active: false, changedAt: 12 });
});

test('reads Homey zone timestamps and renders hierarchical paths safely', () => {
  const parent = readZone({ id: 'a', name: 'Ground floor', active: true, activeLastUpdated: null });
  const child = readZone({ id: 'b', name: 'Hall', parent: 'a', active: false,
    activeLastUpdated: '2026-01-01T10:00:00Z' });
  assert.equal(child.changedAt, Date.UTC(2026, 0, 1, 10));
  assert.equal(zonePath(child, new Map([['a', parent], ['b', child]])), 'Ground floor / Hall');
  assert.equal(zonePath({ ...child, parent: 'b' }, new Map([['b', child]])), 'Hall');
});

test('keeps one continuous active interval across overlapping zones and starts inactivity at the final falling edge', () => {
  const first = observe(initialOccupancy, { active: true, changedAt: 5 }, 6);
  const overlap = observe(first, { active: true, changedAt: 8 }, 9);
  assert.equal(overlap.activeSince, 5);
  const idle = observe(overlap, { active: false, changedAt: 10 }, 11);
  assert.equal(idle.inactiveSince, 10);
  assert.equal(idle.lastActivity, 10);
  assert.equal(observe(idle, { active: false, changedAt: 10 }, 20).inactiveSince, 10);
  assert.equal(observe(idle, { active: null, changedAt: null }, 20).inactiveSince, null);
});

test('switches Home to Away or Night at the exact configured threshold', () => {
  assert.equal(evaluate(home, inactive, defaults, false, 120 * MINUTE - 1).mode, 'Home');
  assert.equal(evaluate(home, inactive, defaults, false, 120 * MINUTE).mode, 'Away');
  assert.equal(evaluate(home, inactive, defaults, true, 120 * MINUTE).mode, 'Night');
  assert.equal(evaluate(home, inactive, { ...defaults, awayMinutes: 10 }, false, 10 * MINUTE).mode, 'Away');
});

test('does not switch Away to Night and Vacation wins at the longer threshold', () => {
  const away = { ...home, mode: 'Away' };
  const night = { ...home, mode: 'Night' };
  assert.equal(evaluate(away, inactive, defaults, true, 130 * MINUTE).mode, 'Away');
  for (const state of [home, away, night]) {
    assert.equal(evaluate(state, inactive, defaults, true, 1440 * MINUTE).mode, 'Vacation');
    assert.equal(evaluate(state, inactive, defaults, false, 1440 * MINUTE).mode, 'Vacation');
  }
  assert.equal(evaluate({ ...home, mode: 'Vacation' }, active, defaults, false, 1).mode, 'Home');
});

test('keeps Night until morning and requires current activity to return Home', () => {
  const night = { ...home, mode: 'Night' };
  const config = parseConfig({ ...defaults, nightActivityMinutes: 0 });
  for (const localTime of ['22:00', '00:00', '05:59']) {
    assert.equal(evaluate(night, active, config, isNight(localTime, config), 7 * 60 * MINUTE).mode, 'Night');
    assert.equal(evaluate(night, inactive, config, isNight(localTime, config), 7 * 60 * MINUTE, true).mode, 'Night');
  }
  const morning = isNight('06:00', config);
  assert.equal(evaluate(night, active, config, morning, 8 * 60 * MINUTE).mode, 'Home');
  assert.equal(evaluate(night, inactive, config, morning, 8 * 60 * MINUTE).mode, 'Night');
  assert.equal(evaluate(night, inactive, config, morning, 8 * 60 * MINUTE, true).mode, 'Home');
});

test('finds the next morning on the local calendar', () => {
  assert.equal(nextMorning('2026-01-31T21:00', '06:00'), '2026-02-01T06:00');
  assert.equal(nextMorning('2026-02-01T05:59', '06:00'), '2026-02-01T06:00');
  assert.equal(nextMorning('2026-02-01T06:00', '06:00'), '2026-02-02T06:00');
  assert.equal(nextMorning('2026-02-01T08:00', '13:00'), '2026-02-01T13:00');
});

test('migrates manual state and retains a selected Night, history and inactivity on restart', () => {
  const memory = new Map();
  const storage = { get: key => memory.get(key), set: (key, value) => memory.set(key, JSON.parse(JSON.stringify(value))) };
  const store = new SettingsStore(storage);
  const state = { ...store.load(0), occupancy: inactive, fired: [5] };
  const away = change(home, 'Away', 'manual', 4);
  memory.set('occupancyState', { ...state, house: { mode: away.mode, history: away.history, manual: true } });
  const restarted = store.load(1500 * MINUTE);
  assert.deepEqual(restarted.house, away);
  assert.equal(restarted.occupancy.inactiveSince, 0);
  assert.deepEqual(restarted.fired, [5]);
  assert.equal(evaluate(restarted.house, active, defaults, false, 1500 * MINUTE).mode, 'Home');

  const night = change(home, 'Night', 'manual-device', 4);
  memory.set('occupancyState', { ...state, house: { mode: night.mode, history: night.history, manual: true } });
  assert.deepEqual(store.load(1500 * MINUTE).house, { ...night, nightSetAt: 4 });
  assert.deepEqual(store.load(1600 * MINUTE).house, { ...night, nightSetAt: 4 });
});
