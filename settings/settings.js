/* exported onHomeyReady */
function onHomeyReady(Homey) {
  const timeFields = ['nightStart', 'nightEnd'];
  const form = document.getElementById('config');
  const zoneList = document.getElementById('zones');
  const status = document.getElementById('status');
  const save = document.getElementById('save');
  const vacationHours = document.getElementById('vacationHours');
  const vacationDuration = document.getElementById('vacationDuration');
  const minutesPerHour = 60;
  let vacationMinutes = vacationHours.valueAsNumber * minutesPerHour;
  let selected = new Set();
  let zonesSignature = '';

  const inactivitySliders = ['away', 'night'].map(mode => {
    const key = `${mode}Minutes`;
    const slider = document.getElementById(`${mode}Delay`);
    const output = document.getElementById(`${mode}Duration`);
    let minutes = slider.valueAsNumber;

    function showDuration() {
      const label = `${minutes} min`;
      output.textContent = minutes === slider.valueAsNumber ? label : `${label} (saved)`;
      slider.setAttribute('aria-valuetext', output.textContent);
    }

    slider.addEventListener('input', () => {
      minutes = slider.valueAsNumber;
      showDuration();
    });
    return {
      key,
      get minutes() { return minutes; },
      load(savedMinutes) {
        if (Number.isInteger(savedMinutes) && savedMinutes > 0) {
          minutes = savedMinutes;
          const step = Number(slider.step);
          const nearest = Math.round(minutes / step) * step;
          slider.value = String(Math.max(Number(slider.min), Math.min(Number(slider.max), nearest)));
        }
        showDuration();
      },
    };
  });

  function showVacationDuration() {
    const hours = Math.floor(vacationMinutes / minutesPerHour);
    const minutes = vacationMinutes % minutesPerHour;
    const label = [hours ? `${hours} h` : '', minutes ? `${minutes} min` : ''].filter(Boolean).join(' ');
    vacationDuration.textContent = label;
    vacationHours.setAttribute('aria-valuetext', label);
  }

  function selectVacationHours(hours) {
    vacationMinutes = hours * minutesPerHour;
    showVacationDuration();
  }

  vacationHours.addEventListener('input', () => selectVacationHours(vacationHours.valueAsNumber));
  for (const preset of document.querySelectorAll('[data-vacation-hours]')) {
    preset.addEventListener('click', () => {
      vacationHours.value = preset.dataset.vacationHours;
      selectVacationHours(vacationHours.valueAsNumber);
    });
  }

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
        `Home mode · ${data.house.mode}`,
        `Occupancy · ${occupancy === null ? 'Unknown' : occupancy ? 'Occupied' : 'Unoccupied'}`,
        `Last activity · ${formatTime(data.occupancy.lastActivity)}`,
        `Inactive since · ${formatTime(data.occupancy.inactiveSince)}`,
        `Inactivity · ${occupancy === false ? `${data.inactivityMinutes} min` : '—'}`,
        `Last zone refresh · ${formatTime(data.lastSync)}`,
      ];
      if (!data.ready) lines.push('Waiting for Homey zone data.');
      else if (data.realtime === false) lines.push('Real-time updates unavailable. Checking zones once a minute.');
      const selectedZoneIds = new Set(data.selectedZoneIds);
      const monitored = data.zones.filter(zone => selectedZoneIds.has(zone.id));
      for (const zone of monitored) {
        const state = !data.ready || zone.active === null ? 'Unknown' : zone.active ? 'Active' : 'Inactive';
        lines.push(`${zone.path} · ${state}`);
      }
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
    const config = { zoneIds: [...selected], vacationMinutes };
    for (const { key, minutes } of inactivitySliders) config[key] = minutes;
    for (const key of timeFields) config[key] = document.getElementById(key).value;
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
      if (Number.isInteger(config?.vacationMinutes) && config.vacationMinutes > 0) {
        // Moving the thumb to the nearest hour must not round the saved delay.
        vacationMinutes = config.vacationMinutes;
        vacationHours.value = String(Math.max(1, Math.round(vacationMinutes / minutesPerHour)));
      }
      showVacationDuration();
      for (const key of timeFields) {
        if (config?.[key] != null) document.getElementById(key).value = config[key];
      }
      for (const { key, load } of inactivitySliders) load(config?.[key]);
      save.disabled = false;
    }
    refreshDiagnostics();
    Homey.ready();
  });
  Homey.on('settings.set', key => {
    if (key === 'occupancyDiagnostics') refreshDiagnostics();
  });
}
