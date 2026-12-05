import type { Trend } from './protocol';

export interface Sample {
  mgdl: number;
  trend: Trend;
  at: number;
}

export type GlucoseState = 'low' | 'in' | 'high';
export type Unit = 'mgdl' | 'mmol';

const MMOL_PER_MGDL = 1 / 18.0182;

/**
 * Deterministic-enough glucose simulator for demo mode: a mean-reverting random
 * walk with occasional meal excursions. It only exists so the whole pairing flow
 * can be exercised without a CGM.
 */
export class DemoSensor {
  private mgdl = 118 + Math.random() * 12;
  private rate = 0.2;
  private mealTicks = 0;

  constructor(private intervalMs = 5000) {}

  setInterval(intervalMs: number): void {
    this.intervalMs = Math.max(1000, intervalMs);
  }

  /**
   * Each demo tick advances a few minutes of physiological time, so a stream of
   * seconds still shows the movement, arrows and excursions of a real CGM day.
   */
  private get minutesPerTick(): number {
    return Math.min(8, Math.max(1.5, this.intervalMs / 1250));
  }

  next(now = Date.now()): Sample {
    if (this.mealTicks <= 0 && Math.random() < 0.03) {
      this.mealTicks = 14 + Math.floor(Math.random() * 14);
    }
    if (this.mealTicks > 0) {
      this.mealTicks -= 1;
      this.rate += 0.12;
    }

    this.rate += (Math.random() - 0.5) * 0.7;
    this.rate += (115 - this.mgdl) * 0.01;
    this.rate = Math.max(-2.8, Math.min(2.8, this.rate));

    const step = this.rate * this.minutesPerTick;
    this.mgdl = Math.max(52, Math.min(292, this.mgdl + step + (Math.random() - 0.5) * 1.4));

    return { mgdl: Math.round(this.mgdl), trend: trendForRate(this.rate), at: now };
  }
}

/** Dexcom-style rate-of-change thresholds, in mg/dL per minute. */
export function trendForRate(rate: number): Trend {
  if (rate > 3) return 'doubleUp';
  if (rate > 2) return 'up';
  if (rate > 1) return 'slantUp';
  if (rate >= -1) return 'flat';
  if (rate >= -2) return 'slantDown';
  if (rate >= -3) return 'down';
  return 'doubleDown';
}

export function glucoseState(mgdl: number, low: number, high: number): GlucoseState {
  if (mgdl < low) return 'low';
  if (mgdl > high) return 'high';
  return 'in';
}

export function unitLabel(unit: Unit): string {
  return unit === 'mmol' ? 'mmol/L' : 'mg/dL';
}

export function formatGlucose(mgdl: number, unit: Unit): string {
  if (unit === 'mmol') return (mgdl * MMOL_PER_MGDL).toFixed(1);
  return String(Math.round(mgdl));
}

export function formatDelta(delta: number | null, unit: Unit): string {
  if (delta === null || Number.isNaN(delta)) return '—';
  const rounded = Math.round(delta);
  const sign = rounded > 0 ? '+' : '';
  if (unit === 'mmol') {
    const value = (delta * MMOL_PER_MGDL).toFixed(1);
    return `${delta > 0 ? '+' : ''}${value}`;
  }
  return `${sign}${rounded}`;
}

/** Converts an mg/dL threshold to the given display unit. */
export function thresholdInUnit(mgdl: number, unit: Unit): number {
  if (unit === 'mmol') return Math.round(mgdl * MMOL_PER_MGDL * 10) / 10;
  return Math.round(mgdl);
}

/** Converts a value typed in the display unit back to mg/dL. */
export function toMgdl(value: number, unit: Unit): number {
  return unit === 'mmol' ? Math.round(value / MMOL_PER_MGDL) : Math.round(value);
}

export function timeOfDay(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
