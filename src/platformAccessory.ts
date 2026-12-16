import { Service, PlatformAccessory, CharacteristicValue } from 'homebridge';
import { WattsThermostatPlatform } from './platform.js';
import { describeError } from './wattsAuth.js';

export class WattsThermostatAccessory {
  private roomTempService: Service;
  private floorTempService: Service;
  private roomTemperature: number;
  private floorTemperature: number;
  private targetFloorTemperature: number;
  private targetFloorMin: number;
  private targetFloorMax: number;
  private targetFloorHold: number;
  private heatingState: boolean;

  constructor(
    private readonly platform: WattsThermostatPlatform,
    private readonly accessory: PlatformAccessory,
  ) {
    this.roomTemperature = 20;
    this.floorTemperature = 20;
    this.targetFloorTemperature = 80;
    this.targetFloorMin = 40;
    this.targetFloorMax = 85;
    this.targetFloorHold = 80;
    this.heatingState = false;

    // Configure device info
    this.accessory.getService(this.platform.Service.AccessoryInformation)!
      .setCharacteristic(this.platform.Characteristic.Manufacturer, 'Watts')
      .setCharacteristic(this.platform.Characteristic.Model, this.accessory.context.device.deviceModel.modelNumber)
      .setCharacteristic(this.platform.Characteristic.SerialNumber, this.accessory.context.device.deviceId);

    // ### Room temperature service (read-only temperature sensor) 
    this.roomTempService = this.accessory.getService(this.platform.Service.TemperatureSensor) || 
                          this.accessory.addService(this.platform.Service.TemperatureSensor, 'Room Temperature');

    // Configure room temperature service
    this.roomTempService.setCharacteristic(this.platform.Characteristic.Name, 'Room Temperature');
    
    this.roomTempService.getCharacteristic(this.platform.Characteristic.CurrentTemperature)
      .onGet(this.getRoomTemperature.bind(this));

    // ### Floor temperature service
    this.floorTempService = this.accessory.getService('Floor Temperature') ||
                           this.accessory.addService(this.platform.Service.Thermostat, 'Floor Temperature', 'floor');

    // Configure floor temperature service (controllable)
    this.floorTempService.setCharacteristic(this.platform.Characteristic.Name, 'Floor Temperature');

    this.floorTempService.getCharacteristic(this.platform.Characteristic.CurrentTemperature)
      .onGet(this.getFloorTemperature.bind(this));

    this.floorTempService.getCharacteristic(this.platform.Characteristic.TargetTemperature)
      .onGet(this.getTargetFloorTemperature.bind(this))
      .onSet(this.setTargetFloorTemperature.bind(this))
      .setProps({
        minValue: this.fahrenheitToCelsius(this.targetFloorMin),
        maxValue: this.fahrenheitToCelsius(this.targetFloorMax),
        minStep: 0.5,
      });

    // Characteristics for floor temp service
    this.floorTempService.getCharacteristic(this.platform.Characteristic.CurrentHeatingCoolingState)
      .onGet(this.getCurrentHeatingCoolingState.bind(this));

    this.floorTempService.getCharacteristic(this.platform.Characteristic.TargetHeatingCoolingState)
      .onGet(this.getTargetHeatingCoolingState.bind(this))
      .onSet(this.setTargetHeatingCoolingState.bind(this));

    // Update values periodically
    setInterval(() => {
      this.updateValues();
    }, 60000);

    // Initial update
    this.updateValues();
  }

  private fahrenheitToCelsius(fahrenheit: number): number {
    return Math.round(((fahrenheit - 32) * 5 / 9) * 10) / 10;
  }

  private celsiusToFahrenheit(celsius: number): number {
    return Math.round(((celsius * 9 / 5) + 32) * 10) / 10;
  }

  async updateValues() {
    try {
      const device = await this.platform.wattsAPI.getDevice(
        this.accessory.context.locationId,
        this.accessory.context.device.deviceId,
      );

      if (device?.data) {
        const data = device.data;
        
        // Update room temperature (convert to Celsius for HomeKit)
        if (data.Sensors?.Room?.Val) {
          this.roomTemperature = data.Sensors.Room.Val;
          this.roomTempService.updateCharacteristic(
            this.platform.Characteristic.CurrentTemperature,
            this.fahrenheitToCelsius(this.roomTemperature),
          );
        }

        // Update floor temperature (convert to Celsius for HomeKit)
        if (data.Sensors?.Floor?.Val) {
          this.floorTemperature = data.Sensors.Floor.Val;
          this.floorTempService.updateCharacteristic(
            this.platform.Characteristic.CurrentTemperature,
            this.fahrenheitToCelsius(this.floorTemperature),
          );
        }

        // Update target floor temperature values and properties
        if (data.Target?.Heat) {
          this.targetFloorTemperature = parseFloat(data.Target.Heat);
          this.targetFloorMin = parseFloat(data.Target.Min);
          this.targetFloorMax = parseFloat(data.Target.Max);
          this.targetFloorHold = parseFloat(data.Target.Hold);

          // Update the characteristic properties with new min/max (in Celsius)
          this.floorTempService.getCharacteristic(this.platform.Characteristic.TargetTemperature)
            .setProps({
              minValue: this.fahrenheitToCelsius(this.targetFloorMin),
              maxValue: this.fahrenheitToCelsius(this.targetFloorMax),
              minStep: 0.5,
            });
            
          this.floorTempService.updateCharacteristic(
            this.platform.Characteristic.TargetTemperature, 
            this.fahrenheitToCelsius(this.targetFloorTemperature),
          );
        }

        // Update heating state
        this.heatingState = data.State?.Op === 'Heat';
        this.floorTempService.updateCharacteristic(
          this.platform.Characteristic.CurrentHeatingCoolingState,
          this.heatingState ? 1 : 0,
        );
      }
    } catch (error) {
      this.platform.log.error(`Error updating values: ${describeError(error)}`);
    }
  }

  async getRoomTemperature(): Promise<CharacteristicValue> {
    return this.fahrenheitToCelsius(this.roomTemperature);
  }

  async getFloorTemperature(): Promise<CharacteristicValue> {
    return this.fahrenheitToCelsius(this.floorTemperature);
  }

  async getTargetFloorTemperature(): Promise<CharacteristicValue> {
    return this.fahrenheitToCelsius(this.targetFloorTemperature);
  }

  async setTargetFloorTemperature(value: CharacteristicValue) {
    try {
      // Convert Celsius value from HomeKit back to Fahrenheit for the API
      const fahrenheitValue = this.celsiusToFahrenheit(value as number);
      
      await this.platform.wattsAPI.updateDeviceSettings(this.accessory.context.device.deviceId, {
        Settings: {
          HeatHold: fahrenheitValue,
        },
      });
      this.targetFloorTemperature = fahrenheitValue;
    } catch (error) {
      this.platform.log.error(`Error setting floor temperature: ${describeError(error)}`);
    }
  }

  async getCurrentHeatingCoolingState(): Promise<CharacteristicValue> {
    return this.heatingState ? 1 : 0;
  }

  async getTargetHeatingCoolingState(): Promise<CharacteristicValue> {
    return this.heatingState ? 1 : 0;
  }

  async setTargetHeatingCoolingState(value: CharacteristicValue) {
    try {
      await this.platform.wattsAPI.updateDeviceSettings(this.accessory.context.device.deviceId, {
        Settings: {
          Mode: value ? 'Heat' : 'Off',
        },
      });
      this.heatingState = Boolean(value);
    } catch (error) {
      this.platform.log.error(`Error setting heating state: ${describeError(error)}`);
    }
  }
}