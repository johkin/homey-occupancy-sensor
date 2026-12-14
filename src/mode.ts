import { Config, MINUTE, Mode } from './config';
import { Occupancy } from './occupancy';

export interface ModeChange {
  previous: Mode;
  mode: Mode;
  at: number;
  reason: 'manual' | 'activity' | 'registered-activity' | 'day-inactivity' | 'night-inactivity' | 'extended-inactivity';
}

export interface House {
  mode: Mode;
  manual: boolean;
  history: ModeChange[];
}

export function change(house: House, mode: Mode, reason: ModeChange['reason'], now: number): House {
  if (mode === house.mode) return house;
  return {
    ...house, mode,
    history: [...house.history.slice(-99), { previous: house.mode, mode, reason, at: now }],
  };
}

export function evaluate(house: House, occupancy: Occupancy, config: Config, night: boolean,
  now: number, activityPulse = false): House {
  if (house.manual) return house;
  if (occupancy.active === true || activityPulse) {
    if (house.mode === 'Night' && night && config.nightActivityMinutes > 0) {
      if (occupancy.activeSince === null || now - occupancy.activeSince < config.nightActivityMinutes * MINUTE) {
        return house;
      }
    }
    return change(house, 'Home', activityPulse ? 'registered-activity' : 'activity', now);
  }
  if (occupancy.inactiveSince === null) return house;

  const idle = now - occupancy.inactiveSince;
  if (idle >= config.vacationMinutes * MINUTE) return change(house, 'Vacation', 'extended-inactivity', now);
  if (house.mode === 'Vacation') return house;
  if (night && house.mode !== 'Away' && idle >= config.nightMinutes * MINUTE) {
    return change(house, 'Night', 'night-inactivity', now);
  }
  if (!night && idle >= config.awayMinutes * MINUTE) return change(house, 'Away', 'day-inactivity', now);
  return house;
}
