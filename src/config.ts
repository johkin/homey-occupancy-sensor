export const MINUTE = 60_000;
export const modes = ['Home', 'Away', 'Night', 'Vacation'] as const;
export type Mode = typeof modes[number];

export interface Config {
  zoneIds: string[];
  awayMinutes: number;
  nightMinutes: number;
  vacationMinutes: number;
  nightStart: string;
  nightEnd: string;
  nightActivityMinutes: number;
}

export const defaults: Config = {
  zoneIds: [],
  awayMinutes: 120,
  nightMinutes: 120,
  vacationMinutes: 1440,
  nightStart: '22:00',
  nightEnd: '06:00',
  nightActivityMinutes: 5,
};

export function parseConfig(value: unknown): Config {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid settings.');
  const config = { ...defaults, ...value } as Config;
  if (!Array.isArray(config.zoneIds) || config.zoneIds.some(id => typeof id !== 'string' || !id)) {
    throw new Error('Select valid Homey zones.');
  }
  for (const key of ['awayMinutes', 'nightMinutes', 'vacationMinutes', 'nightActivityMinutes'] as const) {
    const min = key === 'nightActivityMinutes' ? 0 : 1;
    if (!Number.isInteger(config[key]) || config[key] < min || config[key] > 43_200) {
      throw new Error(`${key} must be a whole number between ${min} and 43200.`);
    }
  }
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (typeof config.nightStart !== 'string' || typeof config.nightEnd !== 'string'
      || !time.test(config.nightStart) || !time.test(config.nightEnd) || config.nightStart === config.nightEnd) {
    throw new Error('Set two different times for the night period.');
  }
  const { awayMinutes, nightMinutes, vacationMinutes, nightStart, nightEnd, nightActivityMinutes } = config;
  return { zoneIds: [...new Set(config.zoneIds)].sort(), awayMinutes, nightMinutes, vacationMinutes,
    nightStart, nightEnd, nightActivityMinutes };
}

export function isNight(localTime: string, config: Config): boolean {
  const { nightStart, nightEnd } = config;
  return nightStart < nightEnd
    ? localTime >= nightStart && localTime < nightEnd
    : localTime >= nightStart || localTime < nightEnd;
}
