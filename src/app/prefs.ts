import type { Unit } from './cgm';

export interface Prefs {
  unit: Unit;
  low: number;
  high: number;
}

const STORAGE_KEY = 'sokeripeer.prefs.v1';
const DEFAULTS: Prefs = { unit: 'mgdl', low: 70, high: 180 };

/** Only display preferences are persisted — never readings or keys. */
export function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    const unit: Unit = parsed.unit === 'mmol' ? 'mmol' : 'mgdl';
    const low =
      typeof parsed.low === 'number' && parsed.low >= 40 && parsed.low <= 120 ? parsed.low : DEFAULTS.low;
    const high =
      typeof parsed.high === 'number' && parsed.high >= 120 && parsed.high <= 400
        ? parsed.high
        : DEFAULTS.high;
    return { unit, low, high: Math.max(high, low + 20) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Storage can be unavailable in private modes; preferences are optional.
  }
}
