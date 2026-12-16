import type { PlatformAccessory } from 'homebridge';
import type { WattsHomePlatform } from '../platform.js';

/** A device as listed in the account (`GET /User` -> `defaultLocationDevices`). */
export interface WattsUserDevice {
  deviceId: string;
  name: string;
  deviceModel?: {
    modelNumber?: string;
    brand?: string;
    productGroup?: string;
    deviceType?: { name?: string };
  };
  [key: string]: unknown;
}

/**
 * Knows how to turn one kind of Watts device into a HomeKit accessory.
 * To support a new product, add a handler and register it in `devices/index.ts`.
 */
export interface DeviceHandler {
  id: string;
  /** Shown in logs. */
  description: string;
  supports(device: WattsUserDevice): boolean;
  create(platform: WattsHomePlatform, accessory: PlatformAccessory): { stop(): void };
}
