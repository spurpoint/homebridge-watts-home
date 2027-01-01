import type { WattsDevice } from '../wattsAPI.js';
import { toCelsius } from './sunstatState.js';

/**
 * Turns the `data` block of a tekmar 564 into the values HomeKit needs. Pure functions.
 * Built from the data in https://github.com/spurpoint/homebridge-watts-home/issues/1
 */

export type Mode = 'off' | 'heat' | 'cool' | 'auto';

export interface Range {
  /** In the device's own units. */
  min: number;
  max: number;
}

export interface TekmarState {
  fahrenheit: boolean;
  step: number;
  currentC?: number;
  /** Percent. */
  humidity?: number;
  heatC?: number;
  coolC?: number;
  heatRange: Range;
  coolRange: Range;
  mode: Mode;
  /** The device's own name for each mode it offers. */
  modeValues: Partial<Record<Mode, string>>;
  activity: 'off' | 'heat' | 'cool';
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const modeOf = (text: string): Mode | undefined =>
  (['off', 'auto', 'cool', 'heat'] as const).find(mode => text.toLowerCase().includes(mode));

/** An absent or faulty sensor still reports a number (often 0), so its status must be checked. */
const reading = (sensor: { Val?: unknown; Status?: unknown } | undefined) =>
  (sensor && isNumber(sensor.Val) && (sensor.Status ?? 'Okay') === 'Okay' ? sensor.Val : undefined);

export function parseTekmar(device: WattsDevice | undefined): TekmarState | undefined {
  const data = device?.data;
  if (!device || device.isConnected === false || !data) {
    return undefined;
  }

  const fahrenheit = !/^c|metric/i.test(String(data.TempUnits?.Val ?? data.Units ?? ''));
  const celsius = (value: unknown) => (isNumber(value) ? toCelsius(value, fahrenheit) : undefined);

  const target = data.Target ?? {};
  const schedule = data.Schedule ?? {};
  // `Target.Min/Max` follow the current mode; the schedule block has the limits for each.
  const range = (min: unknown, max: unknown, fallback: Range): Range => ({
    min: isNumber(min) ? min : isNumber(target.Min) ? target.Min : fallback.min,
    max: isNumber(max) ? max : isNumber(target.Max) ? target.Max : fallback.max,
  });

  const modeValues: Partial<Record<Mode, string>> = {};
  for (const value of Array.isArray(data.Mode?.Enum) ? data.Mode.Enum.map(String) : []) {
    const mode = modeOf(value);
    if (mode) {
      modeValues[mode] = value;
    }
  }

  const op = String(data.State?.Op ?? '').toLowerCase();

  return {
    fahrenheit,
    step: isNumber(target.Steps) && target.Steps > 0 ? target.Steps : 1,
    currentC: celsius(reading(/floor/i.test(String(target.Sensor)) ? data.Sensors?.Floor : data.Sensors?.Room)),
    humidity: reading(data.Sensors?.RH),
    heatC: celsius(target.Heat),
    coolC: celsius(target.Cool),
    heatRange: range(schedule.HeatMin, schedule.HeatMax, fahrenheit ? { min: 40, max: 95 } : { min: 5, max: 35 }),
    coolRange: range(schedule.CoolMin, schedule.CoolMax, fahrenheit ? { min: 45, max: 100 } : { min: 7, max: 38 }),
    mode: modeOf(String(data.Mode?.Val ?? '')) ?? 'off',
    modeValues,
    activity: op.includes('cool') ? 'cool' : op.includes('heat') ? 'heat' : 'off',
  };
}
