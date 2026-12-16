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
    type, value, textContent: '', attributes: {},
    get valueAsNumber() { return Number(this.value); },
    get validity() { return { valid: /^\d+$/u.test(this.value) && this.valueAsNumber >= 1 && this.valueAsNumber <= 43200 }; },
    addEventListener(name, callback) { events.set(name, callback); },
    dispatch(name) { events.get(name)?.({ preventDefault() {} }); },
    setAttribute(name, content) { this.attributes[name] = content; },
  };
}

function openSettings(config) {
  const elements = {
    config: element(), zones: element(), status: element(), save: element(),
    awayMinutes: element('number', '120'), nightMinutes: element('number', '120'),
    awayDelay: Object.assign(element('range', '120'), { max: '480' }),
    nightDelay: Object.assign(element('range', '120'), { max: '480' }),
    vacationHours: element('range', '24'), vacationDuration: element(),
    nightStart: element('time', '22:00'), nightEnd: element('time', '06:00'),
  };
  const preset = { ...element('button'), dataset: { vacationHours: '48' } };
  const writes = [];
  const homey = {
    get(key, callback) { callback(null, key === 'occupancyConfig' ? config : null); },
    set(key, value, callback) {
      assert.equal(key, 'occupancyConfig');
      writes.push(value);
      callback(null);
    },
    ready() {}, on() {},
  };
  const document = {
    getElementById: id => elements[id],
    querySelectorAll: selector => {
      assert.equal(selector, '[data-vacation-hours]');
      return [preset];
    },
  };
  runInNewContext(`${settingsScript}\nonHomeyReady(homey);`, { document, homey });
  return { elements, preset, writes };
}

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
    elements.awayMinutes.value = '25';
    elements.config.dispatch('submit');
    assert.equal(writes.at(-1).awayMinutes, 25);
    assert.equal(writes.at(-1).vacationMinutes, minutes);
    preset.dispatch('click');
    assert.equal(elements.vacationDuration.textContent, '48 h');
    elements.config.dispatch('submit');
    assert.equal(writes.at(-1).vacationMinutes, 2880);
  }
});

test('day and night inactivity sliders show and save independent minute values', () => {
  assert.match(settingsPage, /id="awayDelay" type="range"/u);
  assert.match(settingsPage, /id="nightDelay" type="range"/u);
  const { elements, writes } = openSettings({ awayMinutes: 45, nightMinutes: 2570 });
  assert.equal(elements.awayDelay.value, '45');
  assert.equal(elements.nightDelay.value, '2570');
  assert.equal(elements.nightDelay.max, '2570');
  assert.equal(elements.nightDelay.attributes['aria-valuetext'], '2570 min');

  elements.awayDelay.value = '90';
  elements.awayDelay.dispatch('input');
  assert.equal(elements.awayMinutes.value, '90');
  assert.equal(elements.awayDelay.attributes['aria-valuetext'], '90 min');
  elements.config.dispatch('submit');
  assert.equal(writes.at(-1).awayMinutes, 90);
  assert.equal(writes.at(-1).nightMinutes, 2570);

  elements.nightMinutes.value = '43200';
  elements.nightMinutes.dispatch('input');
  assert.equal(elements.nightDelay.value, '43200');
  assert.equal(elements.nightDelay.max, '43200');
  elements.nightDelay.value = '120';
  elements.nightDelay.dispatch('input');
  elements.config.dispatch('submit');
  assert.equal(writes.at(-1).nightMinutes, 120);
});
