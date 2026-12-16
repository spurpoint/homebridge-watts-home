import type { WattsDevice } from '../wattsAPI.js';

/**
 * Turns the raw `data` block of a Watts device into the values HomeKit needs.
 * Pure functions, so they can be tested without Homebridge.
 *
 * The Watts API reports temperatures in the account's units (Fahrenheit for "Imperial").
 * HomeKit always works in Celsius and converts for display itself.
 */

export type SensorName = 'floor' | 'room';

export interface ThermostatState {
  fahrenheit: boolean;

  /** The sensor the setpoint follows (Watts `Target.Sensor`). */
  controlSensor: SensorName;
  /** Temperature of the control sensor, in Celsius. */
  currentC?: number;
  /** The other sensor, in Celsius. */
  otherC?: number;
  otherName: SensorName;

  targetC?: number;
  minC: number;
  maxC: number;
  /** Device-side limits and step, in the device's own units. */
  minDevice: number;
  maxDevice: number;
  stepDevice: number;

  /** Thermostat mode: true = Heat, false = Off. */
  modeOn: boolean;
  modeOnValue: string;
  modeOffValue: string;
  /** Is it actively heating right now? */
  heating: boolean;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const round1 = (value: number) => Math.round(value * 10) / 10;

export function toCelsius(value: number, fahrenheit: boolean): number {
  return round1(fahrenheit ? (value - 32) * 5 / 9 : value);
}

export function parseThermostat(device: WattsDevice | undefined): ThermostatState | undefined {
  const data = device?.data;
  if (!device || device.isConnected === false || !data) {
    return undefined;
  }

  const unitText = String(data.TempUnits?.Val ?? data.Units ?? '');
  const fahrenheit = !/^c|metric/i.test(unitText);

  const roomRaw = data.Sensors?.Room?.Val;
  const floorRaw = data.Sensors?.Floor?.Val;
  const room = isNumber(roomRaw) ? toCelsius(roomRaw, fahrenheit) : undefined;
  const floor = isNumber(floorRaw) ? toCelsius(floorRaw, fahrenheit) : undefined;

  // Which sensor does the setpoint follow? Default to the floor sensor (floor-heating thermostats).
  const sensorText = String(data.Target?.Sensor ?? '');
  let controlSensor: SensorName = /room|air|amb/i.test(sensorText) ? 'room' : 'floor';
  // If the control sensor has no reading, fall back to the other one.
  if ((controlSensor === 'floor' ? floor : room) === undefined && (controlSensor === 'floor' ? room : floor) !== undefined) {
    controlSensor = controlSensor === 'floor' ? 'room' : 'floor';
  }
  const otherName: SensorName = controlSensor === 'floor' ? 'room' : 'floor';
  const byName = { floor, room };

  const target = data.Target ?? {};
  const minDevice = isNumber(target.Min) ? target.Min : (fahrenheit ? 40 : 5);
  const maxDevice = isNumber(target.Max) ? target.Max : (fahrenheit ? 85 : 30);
  const stepDevice = isNumber(target.Steps) && target.Steps > 0 ? target.Steps : 1;

  const modeText = String(data.Mode?.Val ?? '');
  const modeOn = modeText !== '' && !/off/i.test(modeText);
  const modeEnum: string[] = Array.isArray(data.Mode?.Enum) ? data.Mode.Enum.map(String) : [];

  const op = String(data.State?.Op ?? '');

  return {
    fahrenheit,
    controlSensor,
    currentC: byName[controlSensor],
    otherC: byName[otherName],
    otherName,
    targetC: isNumber(target.Heat) ? toCelsius(target.Heat, fahrenheit) : undefined,
    minC: toCelsius(minDevice, fahrenheit),
    maxC: toCelsius(maxDevice, fahrenheit),
    minDevice,
    maxDevice,
    stepDevice,
    modeOn,
    modeOnValue: modeEnum.find(value => /heat/i.test(value)) ?? 'Heat',
    modeOffValue: modeEnum.find(value => /off/i.test(value)) ?? 'Off',
    heating: modeOn && /heat/i.test(op) && !/off/i.test(op),
  };
}

/** HomeKit's Celsius setpoint -> a value the device accepts: device units, on its step, within its range. */
export function toDeviceTemperature(celsius: number, state: Pick<ThermostatState, 'fahrenheit' | 'minDevice' | 'maxDevice' | 'stepDevice'>): number {
  const raw = state.fahrenheit ? celsius * 9 / 5 + 32 : celsius;
  const stepped = Math.round(raw / state.stepDevice) * state.stepDevice;
  const clamped = Math.min(state.maxDevice, Math.max(state.minDevice, stepped));
  return Math.round(clamped * 100) / 100;
}
