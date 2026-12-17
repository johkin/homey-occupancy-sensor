import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';

const settingsScript = readFileSync(new URL('../settings/settings.js', import.meta.url), 'utf8');
const settingsPage = readFileSync(new URL('../settings/index.html', import.meta.url), 'utf8');

function element(type, value) {
  const events = new Map();
  return {
    type, value, textContent: '', attributes: {}, children: [],
    get valueAsNumber() { return Number(this.value); },
    addEventListener(name, callback) { events.set(name, callback); },
    dispatch(name) { events.get(name)?.({ preventDefault() {} }); },
    setAttribute(name, content) { this.attributes[name] = content; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
  };
}

function openSettings(config, zones) {
  const elements = {
    config: element(), zones: element(), status: element(), save: element(),
    diagnostics: element(), history: element(), 'empty-history': element(),
    awayDelay: Object.assign(element('range', '120'), { min: '15', max: '240', step: '15' }),
    nightDelay: Object.assign(element('range', '120'), { min: '15', max: '240', step: '15' }),
    awayDuration: element(), nightDuration: element(),
    vacationHours: element('range', '24'), vacationDuration: element(),
    nightStart: element('time', '22:00'), nightEnd: element('time', '06:00'),
  };
  const preset = { ...element('button'), dataset: { vacationHours: '48' } };
  const writes = [];
  const diagnostics = zones && {
    zones,
    occupancy: {},
    house: { history: [] },
    selectedZoneIds: config.zoneIds,
    missingZoneIds: [],
  };
  let settingsChanged;
  const homey = {
    get(key, callback) { callback(null, key === 'occupancyConfig' ? config : diagnostics); },
    set(key, value, callback) {
      assert.equal(key, 'occupancyConfig');
      writes.push(value);
      callback(null);
    },
    ready() {},
    on(name, callback) { settingsChanged = callback; },
  };
  const document = {
    getElementById: id => elements[id],
    createElement: element,
    querySelectorAll: selector => {
      assert.equal(selector, '[data-vacation-hours]');
      return [preset];
    },
  };
  runInNewContext(`${settingsScript}\nonHomeyReady(homey);`, { document, homey });
  return { elements, preset, writes, refresh: () => settingsChanged('occupancyDiagnostics') };
}

test('zone picker expands selected paths, preserves collapsed branches and saves individual zones', () => {
  const zones = [
    { id: 'house', name: 'House', parent: null, path: 'House' },
    { id: 'floor', name: 'Ground floor', parent: 'house', path: 'House / Ground floor' },
    { id: 'hall', name: 'Hall', parent: 'floor', path: 'House / Ground floor / Hall' },
    { id: 'upper', name: 'Upstairs', parent: 'house', path: 'House / Upstairs' },
    { id: 'bed', name: 'Bedroom', parent: 'upper', path: 'House / Upstairs / Bedroom' },
  ];
  const { elements, writes, refresh } = openSettings({ zoneIds: ['hall'] }, zones);
  const houseRow = () => elements.zones.children[0].children[0];
  const [houseBox, house] = houseRow().children;
  const [[floorBox, floor], [, upper]] = house.children[1].children.map(row => row.children);
  assert.equal(houseBox.checked, false);
  assert.equal(house.open, true);
  assert.equal(floor.open, true);
  assert.equal(upper.open, false);
  assert.equal(floor.children[0].textContent, 'Ground floor');
  assert.equal(floor.children[1].children[0].children[0].checked, true);
  floorBox.checked = true;
  floorBox.dispatch('change');
  floor.open = false;
  zones[0].active = true;
  refresh();
  assert.equal(houseRow().children[1], house);
  zones[2].name = 'Entry';
  zones[2].path = 'House / Ground floor / Entry';
  refresh();
  const [newFloorBox, newFloor] = houseRow().children[1].children[1].children[0].children;
  assert.equal(newFloor.open, false);
  assert.equal(newFloorBox.checked, true);
  elements.config.dispatch('submit');
  assert.deepEqual(Array.from(writes.at(-1).zoneIds), ['hall', 'floor']);
});

test('settings use an hour slider with a 24-hour default and store whole minutes', () => {
  assert.match(settingsPage, /id="vacationHours" type="range"[^>]*step="1"[^>]*value="24"/u);
  const { elements, writes } = openSettings(null);
  assert.equal(elements.vacationDuration.textContent, '24 h');
  elements.config.dispatch('submit');
  assert.equal(writes.at(-1).vacationMinutes, 1440);
  elements.vacationHours.value = '36';
  elements.vacationHours.dispatch('input');
  assert.equal(elements.vacationHours.attributes['aria-valuetext'], '36 h');
  elements.config.dispatch('submit');
  assert.equal(writes.at(-1).vacationMinutes, 2160);
});

test('saving other settings preserves exact older values, until the slider or a shortcut is used', () => {
  for (const [minutes, label] of [[15, '15 min'], [1475, '24 h 35 min']]) {
    const { elements, preset, writes } = openSettings({ vacationMinutes: minutes });
    assert.equal(elements.vacationDuration.textContent, label);
    elements.awayDelay.value = '30';
    elements.awayDelay.dispatch('input');
    elements.config.dispatch('submit');
    assert.equal(writes.at(-1).awayMinutes, 30);
    assert.equal(writes.at(-1).vacationMinutes, minutes);
    preset.dispatch('click');
    assert.equal(elements.vacationDuration.textContent, '48 h');
    elements.config.dispatch('submit');
    assert.equal(writes.at(-1).vacationMinutes, 2880);
  }
});

test('day and night sliders select quarter-hour delays up to four hours and preserve old values until adjusted', () => {
  for (const mode of ['away', 'night']) {
    assert.match(settingsPage, new RegExp(`id="${mode}Delay" type="range" min="15" max="240" step="15"`, 'u'));
  }
  const { elements, writes } = openSettings({ awayMinutes: 45, nightMinutes: 2570 });
  assert.equal(elements.awayDelay.value, '45');
  assert.equal(elements.nightDelay.value, '240');
  assert.equal(elements.nightDuration.textContent, '2570 min (saved)');

  elements.awayDelay.value = '90';
  elements.awayDelay.dispatch('input');
  assert.equal(elements.awayDuration.textContent, '90 min');
  assert.equal(elements.awayDelay.attributes['aria-valuetext'], '90 min');
  elements.config.dispatch('submit');
  assert.equal(writes.at(-1).awayMinutes, 90);
  assert.equal(writes.at(-1).nightMinutes, 2570);

  elements.nightDelay.value = '135';
  elements.nightDelay.dispatch('input');
  elements.config.dispatch('submit');
  assert.equal(elements.nightDuration.textContent, '135 min');
  assert.equal(writes.at(-1).nightMinutes, 135);
});
