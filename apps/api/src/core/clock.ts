import { Injectable } from '@nestjs/common';
/** Mirrors app_now() in the database. Tests move both together. */
@Injectable()
export class Clock {
  private shiftMs = 0;
  now(): Date { return new Date(Date.now() + this.shiftMs); }
  ms(): number { return Date.now() + this.shiftMs; }
  in(ms: number): Date { return new Date(this.ms() + ms); }
  setShift(ms: number) { if (process.env.NODE_ENV === 'production') throw new Error('The clock cannot be moved in production'); this.shiftMs = ms; }
  get shift() { return this.shiftMs; }
}
export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
