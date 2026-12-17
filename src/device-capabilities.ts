import type { Mode } from './config';

export function modeHistoryCapability(mode: Mode): string {
  return `mode_history_${mode.toLowerCase()}`;
}
