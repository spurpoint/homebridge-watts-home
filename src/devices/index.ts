import { sunstatThermostatHandler } from './sunstatThermostat.js';
import { tekmarThermostatHandler } from './tekmarThermostat.js';
import type { DeviceHandler, WattsUserDevice } from './types.js';

/** Every product the plugin knows how to expose. Add new handlers here. */
export const deviceHandlers: DeviceHandler[] = [sunstatThermostatHandler, tekmarThermostatHandler];

export function findHandler(device: WattsUserDevice): DeviceHandler | undefined {
  return deviceHandlers.find(handler => handler.supports(device));
}

/** "SunstatCorePlus (Thermostat)", for log messages. */
export function describeDevice(device: WattsUserDevice): string {
  const model = device.deviceModel?.modelNumber ?? 'unknown model';
  const type = device.deviceModel?.deviceType?.name;
  return type ? `${model} (${type})` : model;
}

export type { DeviceHandler, WattsUserDevice } from './types.js';
