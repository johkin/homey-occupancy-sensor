import { Config, MINUTE, Mode } from './config';
import { Occupancy } from './occupancy';

export interface ModeChange {
  previous: Mode;
  mode: Mode;
  at: number;
  reason: 'manual' | 'manual-device' | 'activity' | 'registered-activity' | 'day-inactivity' | 'night-inactivity' | 'extended-inactivity' | 'away-duration';
}

export interface House {
  mode: Mode;
  nightSetAt: number | null;
  homeSetAt: number | null;
  history: ModeChange[];
}

export function change(house: House, mode: Mode, reason: ModeChange['reason'], now: number): House {
  if (mode === house.mode) return house;
  return {
    ...house, mode, nightSetAt: null,
    history: [...house.history.slice(-99), { previous: house.mode, mode, reason, at: now }],
  };
}

export function awayStartedAt(house: House): number | null {
  const latest = house.history.at(-1);
  return house.mode === 'Away' && latest?.mode === 'Away' ? latest.at : null;
}

export function vacationDeadline(house: House, config: Config): number | null {
  const started = awayStartedAt(house);
  return started === null ? null : started + config.vacationMinutes * MINUTE;
}

interface ModeSignals {
  activityPulse?: boolean;
  awayActivity?: boolean;
  holdNight?: boolean;
  blockNight?: boolean;
}

export function evaluate(house: House, occupancy: Occupancy, config: Config, night: boolean,
  now: number, signals: ModeSignals = {}): House {
  const activityReason = signals.activityPulse ? 'registered-activity' : 'activity';
  if (house.mode === 'Away') {
    if (signals.awayActivity || signals.activityPulse) {
      return change(house, night && !signals.blockNight ? 'Night' : 'Home', activityReason, now);
    }
    const deadline = vacationDeadline(house, config);
    return deadline !== null && now >= deadline ? change(house, 'Vacation', 'away-duration', now) : house;
  }

  if (occupancy.active === true || signals.activityPulse) {
    if (house.mode === 'Night' && (night || signals.holdNight)) return house;
    return change(house, 'Home', activityReason, now);
  }
  if (house.mode !== 'Home' || occupancy.inactiveSince === null) return house;

  const idle = now - occupancy.inactiveSince;
  if (night && !signals.blockNight && idle >= config.nightMinutes * MINUTE) {
    return change(house, 'Night', 'night-inactivity', now);
  }
  if (!night && idle >= config.awayMinutes * MINUTE) return change(house, 'Away', 'day-inactivity', now);
  return house;
}
