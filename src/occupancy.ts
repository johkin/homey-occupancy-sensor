import { MINUTE } from './config';

export interface Occupancy {
  active: boolean | null;
  activeSince: number | null;
  inactiveSince: number | null;
  lastActivity: number | null;
}

export interface ZoneSignal {
  active: boolean | null;
  changedAt: number | null;
}

export const initialOccupancy: Occupancy = {
  active: null, activeSince: null, inactiveSince: null, lastActivity: null,
};

export function observe(previous: Occupancy, signal: ZoneSignal, now: number): Occupancy {
  const changedAt = signal.changedAt === null ? now : Math.min(signal.changedAt, now);
  if (signal.active === true) {
    if (previous.active === true) return previous;
    return {
      active: true, activeSince: changedAt, inactiveSince: null,
      lastActivity: Math.max(previous.lastActivity ?? 0, changedAt),
    };
  }
  if (signal.active === false) {
    const previousEnd = previous.active === false ? previous.inactiveSince : null;
    const inactiveSince = Math.max(previousEnd ?? 0, previous.lastActivity ?? 0, changedAt);
    const observedActivity = previous.active === true || (previousEnd !== null && inactiveSince > previousEnd);
    return {
      active: false, activeSince: null, inactiveSince,
      lastActivity: observedActivity ? inactiveSince : previous.lastActivity,
    };
  }
  return { ...initialOccupancy, lastActivity: previous.lastActivity };
}

export function idleMinutes(occupancy: Occupancy, now: number): number {
  return occupancy.inactiveSince === null ? 0 : Math.max(0, (now - occupancy.inactiveSince) / MINUTE);
}
