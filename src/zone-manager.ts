import type { ZoneSignal } from './occupancy';

export interface ActiveZone {
  id: string;
  changedAt: number | null;
}

export interface Zone {
  id: string;
  name: string;
  parent: string | null;
  active: boolean | null;
  changedAt: number | null;
}

export function readZone(value: unknown): Zone | null {
  if (!value || typeof value !== 'object') return null;
  const zone = value as Record<string, unknown>;
  if (typeof zone.id !== 'string' || typeof zone.name !== 'string') return null;
  const timestamp = typeof zone.activeLastUpdated === 'string' ? Date.parse(zone.activeLastUpdated) : NaN;
  return {
    id: zone.id,
    name: zone.name,
    parent: typeof zone.parent === 'string' ? zone.parent : null,
    active: typeof zone.active === 'boolean' ? zone.active : null,
    changedAt: Number.isFinite(timestamp) ? timestamp : null,
  };
}

export function combineZones(zones: Map<string, Zone>, ids: string[], now: number,
  fallback: number): ZoneSignal {
  const selected = ids.map(id => zones.get(id));
  const active = selected.filter(zone => zone?.active === true);
  if (active.length > 0) {
    return { active: true, changedAt: Math.min(...active.map(zone => zone?.changedAt ?? now)) };
  }
  if (!selected.length || selected.some(zone => zone?.active !== false)) {
    return { active: null, changedAt: null };
  }
  return { active: false, changedAt: Math.max(...selected.map(zone => zone?.changedAt ?? fallback)) };
}

export function hasContinuedActivity(zones: Map<string, Zone>, previouslyActive: ActiveZone[],
  activeSince: number, now: number): boolean {
  return previouslyActive.some(previous => {
    const zone = zones.get(previous.id);
    if (!zone || zone.changedAt === null || zone.changedAt > now) return false;
    if (zone.active === true) return zone.changedAt === previous.changedAt;
    return zone.active === false && zone.changedAt >= activeSince
      && (previous.changedAt === null || zone.changedAt >= previous.changedAt);
  });
}

export function zonePath(zone: Zone, zones: Map<string, Zone>): string {
  const path = [zone.name];
  const seen = new Set([zone.id]);
  let parent = zone.parent && zones.get(zone.parent);
  while (parent && !seen.has(parent.id)) {
    path.unshift(parent.name);
    seen.add(parent.id);
    parent = parent.parent && zones.get(parent.parent);
  }
  return path.join(' / ');
}
