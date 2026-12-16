/* exported onHomeyReady */
function onHomeyReady(Homey) {
  const fields = ['awayMinutes', 'nightMinutes', 'nightStart', 'nightEnd'];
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
    const input = document.getElementById(`${mode}Minutes`);
    const slider = document.getElementById(`${mode}Delay`);
    const defaultMax = Number(slider.max);

    function syncSlider() {
      const minutes = input.valueAsNumber;
      if (!input.validity.valid) return;
      slider.max = String(Math.max(defaultMax, minutes));
      slider.value = String(minutes);
      slider.setAttribute('aria-valuetext', `${minutes} min`);
    }

    input.addEventListener('input', syncSlider);
    slider.addEventListener('input', () => {
      input.value = slider.value;
      slider.setAttribute('aria-valuetext', `${slider.value} min`);
    });
    return syncSlider;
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
      if (Number.isInteger(config?.vacationMinutes) && config.vacationMinutes > 0) {
        // Moving the thumb to the nearest hour must not round the saved delay.
        vacationMinutes = config.vacationMinutes;
        vacationHours.value = String(Math.max(1, Math.round(vacationMinutes / minutesPerHour)));
      }
      showVacationDuration();
      for (const key of fields) {
        if (config?.[key] != null) document.getElementById(key).value = config[key];
      }
      inactivitySliders.forEach(sync => sync());
      save.disabled = false;
    }
    refreshDiagnostics();
    Homey.ready();
  });
  Homey.on('settings.set', key => {
    if (key === 'occupancyDiagnostics') refreshDiagnostics();
  });
}
