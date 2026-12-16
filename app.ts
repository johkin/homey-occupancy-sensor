import Homey from 'homey';
import { HomeyAPI } from 'homey-api';
import { Config, defaults, isNight, MINUTE, Mode, nextBoundary } from './src/config';
import { FlowManager } from './src/flow-manager';
import { awayStartedAt, change, evaluate, type ModeChange, vacationDeadline } from './src/mode';
import { idleMinutes, initialOccupancy, observe } from './src/occupancy';
import { Scheduler } from './src/scheduler';
import { CONFIG_KEY, SettingsStore, State } from './src/settings-store';
import { combineZones, hasContinuedActivity, readZone, Zone, zonePath } from './src/zone-manager';

interface ZoneApi {
  zones: {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    isConnected(): boolean;
    getZones(options: { $cache: false; $socket: false }): Promise<Record<string, unknown>>;
    on(event: string, callback: (value: unknown) => void): void;
  };
  destroy(): void;
}

const REFRESH_INTERVAL = MINUTE;
const ZONE_EVENTS = ['zone.create', 'zone.update', 'zone.delete'] as const;

function localDateTime(format: Intl.DateTimeFormat, at: number): string {
  const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

class OccupancyApp extends Homey.App {
  private store!: SettingsStore;
  private config: Config = defaults;
  private state!: State;
  private flows!: FlowManager;
  private api?: ZoneApi;
  private zones = new Map<string, Zone>();
  private scheduler = new Scheduler();
  private pending = Promise.resolve();
  private devices = new Set<Homey.Device>();
  private durations: number[] = [];
  private networkError: string | null = null;
  private settingsError: string | null = null;
  private lastSync: number | null = null;
  private ready = false;
  private syncedWhileConnected = false;
  private stopped = false;

  async onInit(): Promise<void> {
    this.store = new SettingsStore(this.homey.settings);
    this.readConfig();
    this.state = this.store.load(Date.now());
    this.flows = new FlowManager(this.homey.flow, error => this.error(error));
    await this.flows.init({
      mode: () => this.state.house.mode,
      setMode: mode => this.setMode(mode),
      activity: () => this.registerActivity(),
      update: () => this.run(async () => {
        await this.loadDurations();
        await this.apply();
      }),
    });
    this.homey.settings.on('set', key => {
      if (key === CONFIG_KEY) this.run(async () => {
        this.readConfig();
        await this.apply();
      });
    });
    this.run(async () => {
      await this.loadDurations();
      await this.refresh();
    });
  }

  async onUninit(): Promise<void> {
    this.stopped = true;
    this.scheduler.stop();
    await this.api?.zones.disconnect().catch(error => this.error(error));
    this.api?.destroy();
  }

  attach(device: Homey.Device): void {
    this.devices.add(device);
    if (this.state) this.run(() => this.updateDevice(device));
  }

  detach(device: Homey.Device): void {
    this.devices.delete(device);
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.pending.then(async () => {
      if (!this.stopped) await operation();
    });
    this.pending = result.catch(error => this.error(error));
    return result;
  }

  private run(operation: () => Promise<void>): void {
    void this.enqueue(operation).catch(() => undefined);
  }

  private async loadDurations(): Promise<void> {
    try {
      this.durations = await this.flows.durations();
    } catch (error) {
      this.error('Could not read inactivity Flow arguments', error);
    }
  }

  private async getZoneApi(): Promise<ZoneApi> {
    if (!this.api) {
      const api: ZoneApi = await HomeyAPI.createAppAPI({ homey: this.homey });
      this.api = api;
      for (const event of ZONE_EVENTS) {
        api.zones.on(event, value => {
          const zone = readZone(value);
          const id = (value as { id?: unknown } | null)?.id;
          const receivedAt = Date.now();
          this.run(async () => {
            if (!this.ready || typeof id !== 'string') return;
            if (event === 'zone.delete') this.zones.delete(id);
            else if (zone) {
              const current = this.zones.get(id);
              if (current?.changedAt != null && zone.changedAt !== null && current.changedAt > zone.changedAt) return;
              if (current && current.active !== zone.active && zone.changedAt === null) zone.changedAt = receivedAt;
              this.zones.set(id, zone);
            } else {
              await this.refresh();
              return;
            }
            await this.apply();
          });
        });
      }
    }
    return this.api;
  }

  private async refresh(): Promise<void> {
    try {
      const api = await this.getZoneApi();
      if (!api.zones.isConnected()) {
        // The HTTP snapshot is usable even if real-time subscription fails.
        void api.zones.connect().catch(error => this.log('Could not subscribe to Homey zones', error));
      }
      const connectedAtRead = api.zones.isConnected();
      const zones = await api.zones.getZones({ $cache: false, $socket: false });
      this.zones = new Map(Object.values(zones).map(readZone)
        .filter((zone): zone is Zone => zone !== null).map(zone => [zone.id, zone]));
      this.ready = true;
      this.syncedWhileConnected = connectedAtRead && api.zones.isConnected();
      this.networkError = null;
      this.lastSync = Date.now();
    } catch (error) {
      this.ready = false;
      this.syncedWhileConnected = false;
      this.networkError = String(error);
      this.error('Could not refresh Homey zones', error);
    }
    await this.apply({ reconcile: true });
  }

  private readConfig(): void {
    try {
      this.config = this.store.config();
      this.settingsError = null;
    } catch (error) {
      this.settingsError = String(error);
    }
  }

  setMode(mode: Mode, source: 'manual' | 'manual-device' = 'manual'): Promise<void> {
    return this.enqueue(() => this.apply({ manualMode: { mode, source } }));
  }

  private registerActivity(): Promise<void> {
    return this.enqueue(() => this.apply({ pulse: true }));
  }

  private async apply(command: { manualMode?: { mode: Mode; source: 'manual' | 'manual-device' }; pulse?: boolean;
    reconcile?: boolean } = {}): Promise<void> {
    if (this.stopped) return;
    const now = Date.now();
    const previous = this.state;
    const sourcesKnown = this.ready;
    if (!this.api?.zones.isConnected()) this.syncedWhileConnected = false;
    const zoneKey = JSON.stringify(this.config.zoneIds);
    const changedSelection = zoneKey !== previous.zoneKey;
    const observedSince = changedSelection ? now : previous.observedSince;
    let occupancy = changedSelection ? { ...initialOccupancy, lastActivity: previous.occupancy.lastActivity }
      : previous.occupancy;
    if (sourcesKnown) {
      const fallback = occupancy.inactiveSince ?? now;
      const signal = combineZones(this.zones, this.config.zoneIds, now, fallback);
      // A new selection cannot inherit inactivity from before it was selected.
      if (signal.changedAt !== null) signal.changedAt = Math.max(observedSince, signal.changedAt);
      const continuedActivity = !changedSelection && signal.active === true && signal.changedAt !== null
        && hasContinuedActivity(this.zones, previous.activeZones ?? [], signal.changedAt, now);
      occupancy = observe(occupancy, signal, now, command.reconcile === true && !continuedActivity);
    }
    if (command.pulse) {
      occupancy = { ...occupancy, lastActivity: now,
        inactiveSince: sourcesKnown && occupancy.active === false ? now : null };
    }

    const activeZones = sourcesKnown
      ? this.config.zoneIds.flatMap(id => {
        const zone = this.zones.get(id);
        return zone?.active === true ? [{ id, changedAt: zone.changedAt }] : [];
      })
      : changedSelection ? [] : previous.activeZones;

    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: this.homey.clock.getTimezone(), year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const localNow = localDateTime(clock, now);
    const localTime = localNow.slice(11);
    let house = previous.house;
    if (command.manualMode) {
      const { mode, source } = command.manualMode;
      house = change(house, mode, source, now);
      if (mode === 'Night') house = { ...house, nightSetAt: now, homeSetAt: null };
      if (mode === 'Home') house = { ...house, homeSetAt: now };
    } else {
      const knownOccupancy = sourcesKnown ? occupancy : initialOccupancy;
      const holdNight = house.mode === 'Night' && house.nightSetAt !== null
        && localNow < nextBoundary(localDateTime(clock, house.nightSetAt), this.config.nightEnd);
      const blockNight = house.homeSetAt !== null
        && localNow < nextBoundary(localDateTime(clock, house.homeSetAt), this.config.nightStart);
      const awayAt = awayStartedAt(house);
      const awayActivity = sourcesKnown && awayAt !== null && activeZones?.some(zone =>
        zone.changedAt !== null && zone.changedAt > awayAt && zone.changedAt <= now);
      house = evaluate(house, knownOccupancy, this.config, isNight(localTime, this.config), now, {
        activityPulse: command.pulse, awayActivity, holdNight, blockNight,
      });
    }

    const idle = occupancy.inactiveSince;
    const fired = new Set(idle !== null && idle === previous.occupancy.inactiveSince && !command.pulse
      ? previous.fired : []);
    const reached = sourcesKnown && idle !== null
      ? this.durations.filter(minutes => now >= idle + minutes * MINUTE && !fired.has(minutes)) : [];
    for (const minutes of reached) fired.add(minutes);
    const state: State = { version: 1, zoneKey, observedSince, occupancy, activeZones, house, fired: [...fired] };
    const deadlines: number[] = [];
    if (sourcesKnown && idle !== null) {
      const { awayMinutes, nightMinutes } = this.config;
      deadlines.push(...[awayMinutes, nightMinutes, ...this.durations]
        .map(minutes => idle + minutes * MINUTE));
    }
    const vacationAt = vacationDeadline(house, this.config);
    if (vacationAt !== null) deadlines.push(vacationAt);
    const refreshAt = (this.lastSync ?? now) + REFRESH_INTERVAL;
    if (!this.ready || !this.syncedWhileConnected) deadlines.push(refreshAt);
    this.scheduler.arm(now, deadlines, () => this.run(async () => {
      const realtime = this.api?.zones.isConnected() === true;
      if (!realtime) this.syncedWhileConnected = false;
      if (!this.ready || (!this.syncedWhileConnected && (realtime || refreshAt <= Date.now()))) {
        await this.loadDurations();
        await this.refresh();
      } else {
        await this.apply();
      }
    }));

    if (JSON.stringify(previous) !== JSON.stringify(state)) this.store.save(state);
    this.state = state;
    this.store.diagnostics({
      ready: sourcesKnown,
      realtime: this.api?.zones.isConnected() === true,
      selectedZoneIds: this.config.zoneIds,
      networkError: this.networkError,
      settingsError: this.settingsError,
      lastSync: this.lastSync,
      zones: Array.from(this.zones.values(), zone => ({ ...zone, path: zonePath(zone, this.zones) }))
        .sort((a, b) => a.path.localeCompare(b.path)),
      missingZoneIds: this.config.zoneIds.filter(id => !this.zones.has(id)),
      occupancy: sourcesKnown ? occupancy : { ...initialOccupancy, lastActivity: occupancy.lastActivity },
      inactivityMinutes: sourcesKnown ? Math.floor(idleMinutes(occupancy, now)) : null,
      localTime,
      house,
    });
    this.flows.publish(previous, state, now, sourcesKnown, command.pulse === true, reached);
    if (house.mode !== previous.house.mode) {
      const transition = house.history.at(-1);
      if (transition) void this.notifyModeChange(transition);
    }
    await Promise.all([...this.devices].map(device => this.updateDevice(device)));
  }

  private async notifyModeChange(transition: ModeChange): Promise<void> {
    try {
      const source = this.homey.__(`timeline.sources.${transition.reason}`);
      const excerpt = this.homey.__('timeline.modeChanged', { mode: transition.mode, source });
      await this.homey.notifications.createNotification({ excerpt });
    } catch (error) {
      this.error('Could not write home mode change to Timeline', error);
    }
  }

  private lastModeChange(): string {
    const latest = this.state.house.history.at(-1);
    if (!latest || !Number.isFinite(latest.at)) return this.homey.__('deviceHistory.empty');
    const when = new Intl.DateTimeFormat(this.homey.i18n.getLanguage(), {
      timeZone: this.homey.clock.getTimezone(),
      dateStyle: 'short',
      timeStyle: 'short',
      hourCycle: 'h23',
    }).format(latest.at);
    return this.homey.__('deviceHistory.entry', {
      previous: this.homey.__(`deviceHistory.modes.${latest.previous}`),
      mode: this.homey.__(`deviceHistory.modes.${latest.mode}`),
      when,
      source: this.homey.__(`timeline.sources.${latest.reason}`),
    });
  }

  private async updateDevice(device: Homey.Device): Promise<void> {
    const active = this.ready ? this.state.occupancy.active : null;
    const status = active === null ? 'unknown' : active ? 'occupied' : 'unoccupied';
    const values = {
      occupancy_status: status,
      house_mode: this.state.house.mode,
      current_house_mode: this.homey.__(`deviceHistory.modes.${this.state.house.mode}`),
      ...(active !== null && { occupancy_history: active }),
      last_mode_change: this.lastModeChange(),
    };
    for (const [capability, value] of Object.entries(values)) {
      if (device.getCapabilityValue(capability) !== value) {
        await device.setCapabilityValue(capability, value).catch(error => this.error(error));
      }
    }
  }
}

export = OccupancyApp;
