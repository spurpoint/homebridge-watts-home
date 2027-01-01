import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import type { WattsHomePlatform } from '../platform.js';
import { describeError } from '../wattsAuth.js';
import { toCelsius, toDeviceTemperature } from './sunstatState.js';
import { safeName } from './sunstatThermostat.js';
import { Mode, Range, TekmarState, parseTekmar } from './tekmarState.js';
import type { DeviceHandler } from './types.js';

const POLL_INTERVAL_MS = 60_000;
const REFRESH_AFTER_SET_MS = 3_000;

type Setpoint = 'HeatHold' | 'CoolHold';

/**
 * tekmar 564 (Invita WiFi Thermostat): one Thermostat tile with Off / Heat / Cool / Auto and humidity.
 * Fan and outdoor sensor are not exposed yet.
 *
 * `Mode` and `HeatHold` writes are confirmed on SunStat thermostats. `CoolHold` follows the same
 * naming but has NOT been confirmed on a real tekmar.
 */
export class TekmarThermostatAccessory {
  private readonly thermostat: Service;
  private state?: TekmarState;
  private pollTimer?: NodeJS.Timeout;
  private refreshTimer?: NodeJS.Timeout;

  constructor(
    private readonly platform: WattsHomePlatform,
    private readonly accessory: PlatformAccessory,
  ) {
    const { Service, Characteristic } = this.platform;
    const device = this.accessory.context.device;
    const name = safeName(device.name);

    this.accessory.getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'tekmar')
      .setCharacteristic(Characteristic.Model, device.deviceModel?.modelNumber ?? '564')
      .setCharacteristic(Characteristic.SerialNumber, device.deviceId);

    this.thermostat = this.accessory.getService(Service.Thermostat) ?? this.accessory.addService(Service.Thermostat, name);
    this.thermostat.setCharacteristic(Characteristic.Name, name);
    this.thermostat.setPrimaryService(true);

    this.thermostat.getCharacteristic(Characteristic.CurrentTemperature)
      .onGet(() => this.read(state => state.currentC));
    this.thermostat.getCharacteristic(Characteristic.TargetTemperature)
      .onGet(() => this.read(state => (state.mode === 'cool' ? state.coolC : state.heatC)))
      .onSet(value => this.setTarget(value as number));
    // Used by HomeKit in Auto mode.
    this.thermostat.getCharacteristic(Characteristic.HeatingThresholdTemperature)
      .onGet(() => this.read(state => state.heatC))
      .onSet(value => this.setSetpoint('HeatHold', value as number));
    this.thermostat.getCharacteristic(Characteristic.CoolingThresholdTemperature)
      .onGet(() => this.read(state => state.coolC))
      .onSet(value => this.setSetpoint('CoolHold', value as number));

    this.thermostat.getCharacteristic(Characteristic.CurrentHeatingCoolingState)
      .onGet(() => this.read(state => this.activityValue(state)));
    this.thermostat.getCharacteristic(Characteristic.TargetHeatingCoolingState)
      .onGet(() => this.read(state => this.modeValue(state.mode)))
      .onSet(value => this.setMode(value));

    this.thermostat.getCharacteristic(Characteristic.TemperatureDisplayUnits)
      .onGet(() => this.unitsValue(this.state))
      .onSet(() => {
        // Display units are set on the device or in the Watts app.
      });

    this.pollTimer = setInterval(() => void this.updateValues(), POLL_INTERVAL_MS);
    this.platform.api.on('shutdown', () => this.stop());
    void this.updateValues();
  }

  stop() {
    clearInterval(this.pollTimer);
    clearTimeout(this.refreshTimer);
  }

  private communicationError() {
    const { HapStatusError, HAPStatus } = this.platform.api.hap;
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  private read<T extends CharacteristicValue>(pick: (state: TekmarState) => T | undefined): T {
    const value = this.state ? pick(this.state) : undefined;
    if (value === undefined) {
      throw this.communicationError();
    }
    return value;
  }

  private modeValue(mode: Mode) {
    const values = this.platform.Characteristic.TargetHeatingCoolingState;
    return { off: values.OFF, heat: values.HEAT, cool: values.COOL, auto: values.AUTO }[mode];
  }

  private activityValue(state: TekmarState) {
    const values = this.platform.Characteristic.CurrentHeatingCoolingState;
    return { off: values.OFF, heat: values.HEAT, cool: values.COOL }[state.activity];
  }

  private unitsValue(state: TekmarState | undefined) {
    const units = this.platform.Characteristic.TemperatureDisplayUnits;
    return state?.fahrenheit === false ? units.CELSIUS : units.FAHRENHEIT;
  }

  // ----- reading from Watts -----

  async updateValues() {
    try {
      const device = await this.platform.wattsAPI.getDevice(
        this.accessory.context.locationId,
        this.accessory.context.device.deviceId,
      );
      this.state = parseTekmar(device);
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

  private publish(state: TekmarState) {
    const { Characteristic } = this.platform;
    const minStep = state.fahrenheit ? 0.1 : state.step;
    const celsius = (value: number) => toCelsius(value, state.fahrenheit);

    // Set the value first, then narrow the range around it, so HomeKit never holds an out-of-range value.
    const temperature = (characteristic: typeof Characteristic.TargetTemperature, value: number | undefined, range: Range) => {
      const min = celsius(range.min);
      // Half a step of headroom: HomeKit counts steps up from the minimum, and rounding drift can exceed the maximum.
      const max = celsius(range.max) + minStep / 2;
      const item = this.thermostat.getCharacteristic(characteristic);
      item.setProps({ minValue: Math.min(min, item.props.minValue!), maxValue: Math.max(max, item.props.maxValue!), minStep });
      if (value !== undefined) {
        item.updateValue(Math.min(celsius(range.max), Math.max(min, value)));
      }
      item.setProps({ minValue: min, maxValue: max });
    };
    temperature(Characteristic.HeatingThresholdTemperature, state.heatC, state.heatRange);
    temperature(Characteristic.CoolingThresholdTemperature, state.coolC, state.coolRange);
    // One dial for both heating and cooling, so its range covers both.
    temperature(Characteristic.TargetTemperature, state.mode === 'cool' ? state.coolC : state.heatC, {
      min: Math.min(state.heatRange.min, state.coolRange.min),
      max: Math.max(state.heatRange.max, state.coolRange.max),
    });

    const mode = this.thermostat.getCharacteristic(Characteristic.TargetHeatingCoolingState);
    const offered = (Object.keys(state.modeValues) as Mode[]).map(name => this.modeValue(name)).sort();
    if (offered.length > 0) {
      mode.updateValue(this.modeValue(state.mode));
      mode.setProps({ validValues: offered });
    }

    if (state.currentC !== undefined) {
      this.thermostat.updateCharacteristic(Characteristic.CurrentTemperature, state.currentC);
    }
    if (state.humidity !== undefined) {
      this.thermostat.getCharacteristic(Characteristic.CurrentRelativeHumidity)
        .onGet(() => this.read(current => current.humidity))
        .updateValue(state.humidity);
    }
    this.thermostat.updateCharacteristic(Characteristic.CurrentHeatingCoolingState, this.activityValue(state));
    this.thermostat.updateCharacteristic(Characteristic.TemperatureDisplayUnits, this.unitsValue(state));
  }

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
  }

  // ----- writing to Watts -----

  /** The single target dial: which setpoint it means depends on the mode. */
  private async setTarget(celsius: number) {
    // HomeKit can change mode and temperature in one go; let the mode handler run first.
    await new Promise(resolve => setImmediate(resolve));
    const state = this.state;
    if (!state) {
      throw this.communicationError();
    }
    let setpoint: Setpoint = state.mode === 'cool' ? 'CoolHold' : 'HeatHold';
    // In Auto, change whichever setpoint is closer to the request.
    if (state.mode === 'auto' && state.heatC !== undefined && state.coolC !== undefined
      && Math.abs(celsius - state.coolC) < Math.abs(celsius - state.heatC)) {
      setpoint = 'CoolHold';
    }
    await this.setSetpoint(setpoint, celsius);
  }

  private async setSetpoint(setpoint: Setpoint, celsius: number) {
    const state = this.state;
    if (!state) {
      throw this.communicationError();
    }
    const range = setpoint === 'CoolHold' ? state.coolRange : state.heatRange;
    const value = toDeviceTemperature(celsius, {
      fahrenheit: state.fahrenheit, minDevice: range.min, maxDevice: range.max, stepDevice: state.step,
    });
    await this.send({ [setpoint]: value }, setpoint);
    this.refreshSoon();
  }

  private async setMode(value: CharacteristicValue) {
    const state = this.state;
    if (!state) {
      throw this.communicationError();
    }
    const mode = (Object.keys(state.modeValues) as Mode[]).find(name => this.modeValue(name) === value);
    if (!mode) {
      throw this.communicationError();
    }
    // Update before sending, so a temperature change arriving alongside uses the new mode.
    const previous = state.mode;
    state.mode = mode;
    try {
      await this.send({ Mode: state.modeValues[mode] }, 'Mode');
    } catch (error) {
      state.mode = previous;
      throw error;
    }
    this.refreshSoon();
  }

  private async send(settings: { Mode?: string; HeatHold?: number; CoolHold?: number }, what: string) {
    this.platform.log.info(`${this.accessory.displayName}: sending ${JSON.stringify(settings)}`);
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

export const tekmarThermostatHandler: DeviceHandler = {
  id: 'tekmar-564',
  description: 'tekmar 564 thermostat',
  supports: device => /^\s*(tekmar\s*)?564\s*$/i.test(device.deviceModel?.modelNumber ?? ''),
  create: (platform, accessory) => new TekmarThermostatAccessory(platform, accessory),
};
