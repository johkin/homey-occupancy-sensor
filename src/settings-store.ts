import { Config, defaults, parseConfig } from './config';
import { House } from './mode';
import { initialOccupancy, Occupancy } from './occupancy';
import type { ActiveZone } from './zone-manager';

export const CONFIG_KEY = 'occupancyConfig';
export const DIAGNOSTICS_KEY = 'occupancyDiagnostics';
const STATE_KEY = 'occupancyState';

export interface State {
  version: 1;
  zoneKey: string;
  observedSince: number;
  occupancy: Occupancy;
  activeZones?: ActiveZone[];
  house: House;
  fired: number[];
}

interface Settings {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export class SettingsStore {
  constructor(private readonly settings: Settings) {}

  config(): Config {
    const value = this.settings.get(CONFIG_KEY);
    return value == null ? defaults : parseConfig(value);
  }

  load(now: number): State {
    const stored = this.settings.get(STATE_KEY) as State | null;
    if (stored?.version === 1) return stored;
    return {
      version: 1, zoneKey: '', observedSince: now, occupancy: initialOccupancy, fired: [],
      house: { mode: 'Home', manual: false, history: [] },
    };
  }

  save(state: State): void {
    this.settings.set(STATE_KEY, state);
  }

  diagnostics(value: unknown): void {
    this.settings.set(DIAGNOSTICS_KEY, value);
  }
}
