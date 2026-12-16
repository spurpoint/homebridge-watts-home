import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import type { WattsHomePlatform } from '../platform.js';
import { describeError } from '../wattsAuth.js';
import { ThermostatState, parseThermostat, toCelsius, toDeviceTemperature } from './sunstatState.js';
import type { DeviceHandler } from './types.js';

/** HomeKit only accepts letters, numbers, spaces and apostrophes in names, starting and ending with a letter or number. */
export function safeName(name: unknown): string {
  const cleaned = String(name ?? '').replace(/[^\p{L}\p{N} ']+/gu, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  return cleaned || 'Thermostat';
}

const POLL_INTERVAL_MS = 60_000;
/** After a change, re-read the device shortly so HomeKit shows what Watts actually accepted. */
const REFRESH_AFTER_SET_MS = 3_000;

/**
 * One HomeKit accessory per SunStat floor-heating thermostat, shown as a single Thermostat tile.
 *
 *  - The Thermostat's current temperature is the sensor the device controls to (floor or room).
 *  - Optionally ("showSecondarySensor") the other sensor is added as a linked temperature sensor.
 *  - Modes are Off / Heat only (Watts has no cooling on these thermostats).
 */
export class SunstatThermostatAccessory {
  private readonly displayName: string;
  private readonly thermostat: Service;
  private secondary?: Service;
  private state?: ThermostatState;
  private pollTimer?: NodeJS.Timeout;
  private refreshTimer?: NodeJS.Timeout;

  constructor(
    private readonly platform: WattsHomePlatform,
    private readonly accessory: PlatformAccessory,
  ) {
    const { Service, Characteristic } = this.platform;
    const device = this.accessory.context.device;
    const name = safeName(device.name);
    this.displayName = name;

    this.accessory.getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Watts')
      .setCharacteristic(Characteristic.Model, device.deviceModel?.modelNumber ?? 'Thermostat')
      .setCharacteristic(Characteristic.SerialNumber, device.deviceId);

    // Earlier versions exposed a "floor" Thermostat and a separate Room sensor. Drop them.
    const legacyThermostat = this.accessory.getServiceById(Service.Thermostat, 'floor');
    if (legacyThermostat) {
      this.accessory.removeService(legacyThermostat);
    }
    for (const service of this.accessory.services.filter(s => s.UUID === Service.TemperatureSensor.UUID && !s.subtype)) {
      this.accessory.removeService(service);
    }

    // ### The Thermostat (primary service)
    this.thermostat = this.accessory.getService(Service.Thermostat) ?? this.accessory.addService(Service.Thermostat, name);
    this.thermostat.setCharacteristic(Characteristic.Name, name);
    this.thermostat.setPrimaryService(true);

    this.thermostat.getCharacteristic(Characteristic.CurrentTemperature)
      .onGet(() => this.read(state => state.currentC));

    this.thermostat.getCharacteristic(Characteristic.TargetTemperature)
      .setProps({ minValue: 4.5, maxValue: 29.5, minStep: 0.1 })
      .onGet(() => this.read(state => state.targetC))
      .onSet(this.setTargetTemperature.bind(this));

    // Watts thermostats heat or are off; there is no cooling or auto.
    this.thermostat.getCharacteristic(Characteristic.CurrentHeatingCoolingState)
      .setProps({ validValues: [Characteristic.CurrentHeatingCoolingState.OFF, Characteristic.CurrentHeatingCoolingState.HEAT] })
      .onGet(() => this.read(state => (state.heating
        ? Characteristic.CurrentHeatingCoolingState.HEAT
        : Characteristic.CurrentHeatingCoolingState.OFF)));

    this.thermostat.getCharacteristic(Characteristic.TargetHeatingCoolingState)
      .setProps({ validValues: [Characteristic.TargetHeatingCoolingState.OFF, Characteristic.TargetHeatingCoolingState.HEAT] })
      .onGet(() => this.read(state => (state.modeOn
        ? Characteristic.TargetHeatingCoolingState.HEAT
        : Characteristic.TargetHeatingCoolingState.OFF)))
      .onSet(this.setTargetMode.bind(this));

    this.thermostat.getCharacteristic(Characteristic.TemperatureDisplayUnits)
      .onGet(() => (this.state?.fahrenheit === false
        ? Characteristic.TemperatureDisplayUnits.CELSIUS
        : Characteristic.TemperatureDisplayUnits.FAHRENHEIT))
      .onSet(() => {
        // Display units are a per-device setting in the Watts app; HomeKit's choice is ignored.
      });

    // ### Optional second sensor, linked to the thermostat
    const existing = this.accessory.getServiceById(Service.TemperatureSensor, 'other');
    if (this.platform.config.showSecondarySensor) {
      this.secondary = existing ?? this.accessory.addService(Service.TemperatureSensor, `${name} Room`, 'other');
      this.thermostat.addLinkedService(this.secondary);
      this.secondary.getCharacteristic(Characteristic.CurrentTemperature)
        .onGet(() => this.read(state => state.otherC));
    } else if (existing) {
      this.accessory.removeService(existing);
    }

    this.pollTimer = setInterval(() => void this.updateValues(), POLL_INTERVAL_MS);
    this.platform.api.on('shutdown', () => this.stop());
    void this.updateValues();
  }

  stop() {
    clearInterval(this.pollTimer);
    clearTimeout(this.refreshTimer);
  }

  // ----- HomeKit errors -----

  private communicationError() {
    const { HapStatusError, HAPStatus } = this.platform.api.hap;
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  /** Read one value from the latest device state, or report "No Response" to HomeKit. */
  private read<T extends CharacteristicValue>(pick: (state: ThermostatState) => T | undefined): T {
    const value = this.state ? pick(this.state) : undefined;
    if (value === undefined) {
      throw this.communicationError();
    }
    return value;
  }

  // ----- reading from Watts -----

  async updateValues() {
    try {
      const device = await this.platform.wattsAPI.getDevice(
        this.accessory.context.locationId,
        this.accessory.context.device.deviceId,
      );
      this.state = parseThermostat(device);
      if (this.state) {
        this.publish(this.state);
      } else {
        this.platform.log.warn(`${this.accessory.displayName}: thermostat is offline or not reported by Watts.`);
        this.publishOffline();
      }
    } catch (error) {
      this.platform.log.error(`Error updating values: ${describeError(error)}`);
    }
  }

  private publish(state: ThermostatState) {
    const { Characteristic } = this.platform;

    // Keep HomeKit's range in step with the device before pushing values into it.
    // Fahrenheit devices: a fine Celsius step keeps every whole degree F an exact HomeKit value
    // (the write path rounds to the device's own step). Celsius devices: use the device's step.
    this.thermostat.getCharacteristic(Characteristic.TargetTemperature)
      .setProps({ minValue: state.minC, maxValue: state.maxC, minStep: state.fahrenheit ? 0.1 : state.stepDevice });

    if (state.currentC !== undefined) {
      this.thermostat.updateCharacteristic(Characteristic.CurrentTemperature, state.currentC);
    }
    if (state.targetC !== undefined) {
      this.thermostat.updateCharacteristic(
        Characteristic.TargetTemperature,
        Math.min(state.maxC, Math.max(state.minC, state.targetC)),
      );
    }
    this.thermostat.updateCharacteristic(
      Characteristic.CurrentHeatingCoolingState,
      state.heating ? Characteristic.CurrentHeatingCoolingState.HEAT : Characteristic.CurrentHeatingCoolingState.OFF,
    );
    this.thermostat.updateCharacteristic(
      Characteristic.TargetHeatingCoolingState,
      state.modeOn ? Characteristic.TargetHeatingCoolingState.HEAT : Characteristic.TargetHeatingCoolingState.OFF,
    );
    this.thermostat.updateCharacteristic(
      Characteristic.TemperatureDisplayUnits,
      state.fahrenheit ? Characteristic.TemperatureDisplayUnits.FAHRENHEIT : Characteristic.TemperatureDisplayUnits.CELSIUS,
    );

    if (this.secondary) {
      this.secondary.updateCharacteristic(Characteristic.Name, `${this.displayName} ${state.otherName === 'room' ? 'Room' : 'Floor'}`);
      if (state.otherC !== undefined) {
        this.secondary.updateCharacteristic(Characteristic.CurrentTemperature, state.otherC);
      }
    }
  }

  /** Make HomeKit show "No Response" instead of stale numbers. */
  private publishOffline() {
    const { Characteristic } = this.platform;
    const error = this.communicationError();
    for (const characteristic of [
      Characteristic.CurrentTemperature,
      Characteristic.TargetTemperature,
      Characteristic.CurrentHeatingCoolingState,
      Characteristic.TargetHeatingCoolingState,
    ]) {
      this.thermostat.updateCharacteristic(characteristic, error);
    }
    this.secondary?.updateCharacteristic(Characteristic.CurrentTemperature, error);
  }

  // ----- writing to Watts -----

  private async setTargetTemperature(value: CharacteristicValue) {
    const state = this.state;
    if (!state) {
      throw this.communicationError();
    }
    const deviceTemperature = toDeviceTemperature(value as number, state);
    await this.send({ HeatHold: deviceTemperature }, 'target temperature');
    state.targetC = toCelsius(deviceTemperature, state.fahrenheit);
    // Show the value the device actually accepted (whole degrees) straight away. HomeKit stores the
    // requested value once this handler returns, so correct it right afterwards.
    const accepted = state.targetC;
    setImmediate(() => this.thermostat.updateCharacteristic(this.platform.Characteristic.TargetTemperature, accepted));
    this.refreshSoon();
  }

  private async setTargetMode(value: CharacteristicValue) {
    const state = this.state;
    if (!state) {
      throw this.communicationError();
    }
    const on = value === this.platform.Characteristic.TargetHeatingCoolingState.HEAT;
    await this.send({ Mode: on ? state.modeOnValue : state.modeOffValue }, 'mode');
    state.modeOn = on;
    if (!on) {
      state.heating = false;
    }
    this.refreshSoon();
  }

  private async send(settings: { Mode?: string; HeatHold?: number }, what: string) {
    try {
      await this.platform.wattsAPI.updateDeviceSettings(this.accessory.context.device.deviceId, { Settings: settings });
    } catch (error) {
      this.platform.log.error(`Error setting ${what}: ${describeError(error)}`);
      throw this.communicationError();
    }
  }

  private refreshSoon() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.updateValues(), REFRESH_AFTER_SET_MS);
  }
}

/**
 * SunStat floor-heating thermostats. Tested on the SunStat Core Plus; the other SunStat models
 * (Connect, Connect Plus, Command Plus) are recognised by name and expected to report the same data.
 */
export const sunstatThermostatHandler: DeviceHandler = {
  id: 'sunstat-thermostat',
  description: 'SunStat floor-heating thermostat',
  supports: device => /sun\s*stat/i.test(device.deviceModel?.modelNumber ?? ''),
  create: (platform, accessory) => new SunstatThermostatAccessory(platform, accessory),
};
