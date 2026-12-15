/* exported onHomeyReady */
function onHomeyReady(Homey) {
  const fields = ['awayMinutes', 'nightMinutes', 'vacationMinutes', 'nightStart', 'nightEnd', 'nightActivityMinutes'];
  const form = document.getElementById('config');
  const zoneList = document.getElementById('zones');
  const status = document.getElementById('status');
  const save = document.getElementById('save');
  let selected = new Set();
  let zonesSignature = '';

  function formatTime(value) {
    return value == null ? '—' : new Date(value).toLocaleString();
  }

  function renderZones(zones) {
    const signature = JSON.stringify(zones.map(({ id, path }) => [id, path]));
    if (signature === zonesSignature) return;
    zonesSignature = signature;
    const available = new Set(zones.map(zone => zone.id));
    const missing = [...selected].filter(id => !available.has(id))
      .map(id => ({ id, path: `Missing zone (${id})` }));
    const rows = [...zones, ...missing];
    zoneList.replaceChildren();
    if (!rows.length) zoneList.textContent = 'No zones available yet.';
    for (const zone of rows) {
      const row = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = selected.has(zone.id);
      box.addEventListener('change', () => {
        if (box.checked) selected.add(zone.id);
        else selected.delete(zone.id);
      });
      row.append(box, zone.path);
      zoneList.append(row);
    }
  }

  function refreshDiagnostics() {
    Homey.get('occupancyDiagnostics', (error, data) => {
      if (error || !data) return;
      renderZones(data.zones);
      const occupancy = data.occupancy.active;
      const lines = [
        `Home mode · ${data.house.mode} (${data.house.manual ? 'manual' : 'automatic'})`,
        `Occupancy · ${occupancy === null ? 'Unknown' : occupancy ? 'Occupied' : 'Unoccupied'}`,
        `Last activity · ${formatTime(data.occupancy.lastActivity)}`,
        `Inactive since · ${formatTime(data.occupancy.inactiveSince)}`,
        `Inactivity · ${occupancy === false ? `${data.inactivityMinutes} min` : '—'}`,
        `Last zone refresh · ${formatTime(data.lastSync)}`,
      ];
      if (!data.ready) lines.push('Waiting for Homey zone data.');
      if (data.missingZoneIds.length) lines.push('Some monitored zones are missing from Homey.');
      if (data.networkError) lines.push(data.networkError);
      if (data.settingsError) lines.push(data.settingsError);
      document.getElementById('diagnostics').textContent = lines.join('\n');

      const rows = [...data.house.history].reverse().map(entry => {
        const li = document.createElement('li');
        li.textContent = `${formatTime(entry.at)} · ${entry.previous} → ${entry.mode} (${entry.reason.replaceAll('-', ' ')})`;
        return li;
      });
      document.getElementById('history').replaceChildren(...rows);
      document.getElementById('empty-history').hidden = rows.length > 0;
    });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const config = { zoneIds: [...selected] };
    for (const key of fields) {
      const input = document.getElementById(key);
      config[key] = input.type === 'number' ? input.valueAsNumber : input.value;
    }
    if (config.nightStart === config.nightEnd) {
      status.textContent = 'Choose different start and end times for the night period.';
      return;
    }
    save.disabled = true;
    Homey.set('occupancyConfig', config, error => {
      save.disabled = false;
      status.textContent = error ? String(error) : 'Settings saved.';
      refreshDiagnostics();
    });
  });

  Homey.get('occupancyConfig', (error, config) => {
    if (error) status.textContent = String(error);
    else {
      selected = new Set(config?.zoneIds ?? []);
      for (const key of fields) {
        if (config?.[key] != null) document.getElementById(key).value = config[key];
      }
      save.disabled = false;
    }
    refreshDiagnostics();
    Homey.ready();
  });
  Homey.on('settings.set', key => {
    if (key === 'occupancyDiagnostics') refreshDiagnostics();
  });
}
