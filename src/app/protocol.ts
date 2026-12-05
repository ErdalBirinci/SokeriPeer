/** Wire protocol between the sharing host and the following guest. */

export type Trend =
  | 'doubleUp'
  | 'up'
  | 'slantUp'
  | 'flat'
  | 'slantDown'
  | 'down'
  | 'doubleDown';

export const TREND_ORDER: readonly Trend[] = [
  'doubleUp',
  'up',
  'slantUp',
  'flat',
  'slantDown',
  'down',
  'doubleDown',
];

export interface TrendMeta {
  glyph: string;
  label: string;
}

export const TREND_META: Record<Trend, TrendMeta> = {
  doubleUp: { glyph: '↑↑', label: 'Rising fast' },
  up: { glyph: '↑', label: 'Rising' },
  slantUp: { glyph: '↗', label: 'Rising slowly' },
  flat: { glyph: '→', label: 'Steady' },
  slantDown: { glyph: '↘', label: 'Falling slowly' },
  down: { glyph: '↓', label: 'Falling' },
  doubleDown: { glyph: '↓↓', label: 'Falling fast' },
};

export interface Reading {
  seq: number;
  at: number;
  mgdl: number;
  trend: Trend;
  delta: number | null;
}

export type Message =
  | { t: 'hello'; v: 1; role: 'host' | 'guest'; name: string; pinRequired: boolean; pin?: string }
  | { t: 'auth'; ok: boolean; reason?: string }
  | { t: 'reading'; seq: number; at: number; mgdl: number; trend: Trend; delta: number | null }
  | { t: 'ack'; seq: number }
  | { t: 'ping'; at: number }
  | { t: 'pong'; at: number }
  | { t: 'bye'; reason: string };

export function isTrend(value: unknown): value is Trend {
  return typeof value === 'string' && (TREND_ORDER as readonly string[]).includes(value);
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

export function sanitizeName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(CONTROL_CHARS, '').trim().slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 1_500_000_000_000;
}

function isFiniteNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** Strict validation of a decrypted payload. Unknown or malformed frames are dropped. */
export function parseMessage(raw: unknown): Message | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const type = value.t;

  switch (type) {
    case 'hello': {
      const role = value.role;
      if (role !== 'host' && role !== 'guest') return null;
      if (value.v !== 1) return null;
      const pin = typeof value.pin === 'string' ? value.pin : undefined;
      if (pin !== undefined && !/^\d{4}$/.test(pin)) return null;
      return {
        t: 'hello',
        v: 1,
        role,
        name: sanitizeName(value.name, role === 'host' ? 'Host' : 'Follower'),
        pinRequired: value.pinRequired === true,
        ...(pin ? { pin } : {}),
      };
    }
    case 'auth': {
      if (typeof value.ok !== 'boolean') return null;
      const reason =
        typeof value.reason === 'string' ? value.reason.replace(CONTROL_CHARS, '').slice(0, 120) : undefined;
      return { t: 'auth', ok: value.ok, ...(reason ? { reason } : {}) };
    }
    case 'reading': {
      if (!isInt(value.seq, 1, 10_000_000)) return null;
      if (!isTimestamp(value.at)) return null;
      if (!isFiniteNumber(value.mgdl, 10, 800)) return null;
      if (!isTrend(value.trend)) return null;
      const delta = isFiniteNumber(value.delta, -600, 600) ? value.delta : null;
      return {
        t: 'reading',
        seq: value.seq,
        at: value.at,
        mgdl: Math.round(value.mgdl),
        trend: value.trend,
        delta,
      };
    }
    case 'ack': {
      if (!isInt(value.seq, 1, 10_000_000)) return null;
      return { t: 'ack', seq: value.seq };
    }
    case 'ping': {
      if (!isTimestamp(value.at)) return null;
      return { t: 'ping', at: value.at };
    }
    case 'pong': {
      if (!isTimestamp(value.at)) return null;
      return { t: 'pong', at: value.at };
    }
    case 'bye': {
      const reason =
        typeof value.reason === 'string' ? value.reason.replace(CONTROL_CHARS, '').slice(0, 120) : '';
      return { t: 'bye', reason: reason || 'Session ended' };
    }
    default:
      return null;
  }
}
