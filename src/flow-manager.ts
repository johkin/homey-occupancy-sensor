import type { App, FlowCardTrigger, FlowToken } from 'homey';
import { Mode, modes } from './config';
import { idleMinutes } from './occupancy';
import type { State } from './settings-store';

const tokenTypes = {
  mode: ['string', 'Home mode', 'Home'],
  previous_mode: ['string', 'Previous home mode', ''],
  last_activity: ['string', 'Last activity (ISO 8601)', ''],
  inactivity_minutes: ['number', 'Inactivity in minutes', 0],
  occupied: ['boolean', 'Occupied', false],
  occupancy_known: ['boolean', 'Occupancy known', false],
} as const;

export function duration(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 43_200
    ? value : null;
}

function readMode(value: unknown): Mode {
  if (typeof value !== 'string' || !modes.includes(value as Mode)) throw new Error('Invalid home mode.');
  return value as Mode;
}

export class FlowManager {
  private tokens = new Map<keyof typeof tokenTypes, FlowToken>();
  private values = new Map<keyof typeof tokenTypes, string | number | boolean>();
  private publishing = Promise.resolve();
  private thresholds: FlowCardTrigger;

  constructor(private readonly flow: App['homey']['flow'], private readonly report: (error: unknown) => void) {
    this.thresholds = flow.getTriggerCard('no_activity');
  }

  async init(handlers: {
    mode: () => Mode;
    setMode: (mode: Mode) => Promise<void>;
    activity: () => Promise<void>;
    reevaluate: () => Promise<void>;
    update: () => void;
  }): Promise<void> {
    this.flow.getTriggerCard('mode_changed_to').registerRunListener(async (args, state) => {
      return args.mode === state.mode;
    });
    this.thresholds.registerRunListener(async (args, state) => duration(args.minutes) === state.minutes);
    this.thresholds.on('update', handlers.update);
    this.flow.getConditionCard('mode_is').registerRunListener(async args => args.mode === handlers.mode());
    this.flow.getActionCard('set_mode').registerRunListener(async args => handlers.setMode(readMode(args.mode)));
    this.flow.getActionCard('register_activity').registerRunListener(handlers.activity);
    this.flow.getActionCard('resume_automatic').registerRunListener(handlers.reevaluate);

    for (const key of Object.keys(tokenTypes) as (keyof typeof tokenTypes)[]) {
      const [type, title, value] = tokenTypes[key];
      this.tokens.set(key, await this.flow.createToken(key, { type, title, value }));
    }
  }

  async durations(): Promise<number[]> {
    const values: { minutes?: unknown }[] = await this.thresholds.getArgumentValues();
    return [...new Set(values.map(value => duration(value.minutes)).filter(value => value !== null))];
  }

  publish(previous: State, state: State, now: number, sourcesKnown: boolean, pulse: boolean,
    reached: number[]): void {
    const active = sourcesKnown ? state.occupancy.active : null;
    const tokens = {
      mode: state.house.mode,
      previous_mode: state.house.history.at(-1)?.previous ?? '',
      last_activity: state.occupancy.lastActivity === null ? '' : new Date(state.occupancy.lastActivity).toISOString(),
      inactivity_minutes: active === false ? Math.floor(idleMinutes(state.occupancy, now)) : 0,
      occupied: active === true,
      occupancy_known: active !== null,
    };
    const triggers: { id: string; state?: object }[] = [];
    if (previous.house.mode !== state.house.mode) {
      triggers.push({ id: 'mode_changed' }, { id: 'mode_changed_to', state: { mode: state.house.mode } });
    }
    const occupancyChanged = active !== null && previous.occupancy.active !== active;
    if (occupancyChanged) triggers.push({ id: 'occupancy_changed' });
    if ((occupancyChanged && active) || pulse) triggers.push({ id: 'occupancy_detected' });
    for (const minutes of reached) triggers.push({ id: 'no_activity', state: { minutes } });

    this.publishing = this.publishing.then(async () => {
      for (const key of Object.keys(tokens) as (keyof typeof tokens)[]) {
        const value = tokens[key];
        if (this.values.get(key) === value) continue;
        try {
          await this.tokens.get(key)?.setValue(value);
          this.values.set(key, value);
        } catch (error) {
          this.report(error);
        }
      }
      for (const trigger of triggers) {
        void this.flow.getTriggerCard(trigger.id).trigger(tokens, trigger.state).catch(this.report);
      }
    }).catch(this.report);
  }
}
