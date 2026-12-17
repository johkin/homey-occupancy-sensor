import { MINUTE } from './config';

export class Scheduler {
  private timer?: ReturnType<typeof setTimeout>;

  arm(now: number, deadlines: number[], run: () => void): void {
    this.stop();
    const nextMinute = (Math.floor(now / MINUTE) + 1) * MINUTE;
    const next = Math.min(nextMinute, ...deadlines.filter(time => time > now));
    this.timer = setTimeout(run, Math.max(1, next - now));
  }

  stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
  }
}
