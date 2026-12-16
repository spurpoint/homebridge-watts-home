import { API, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig, Service, Characteristic } from 'homebridge';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { WattsThermostatAccessory } from './platformAccessory.js';
import { WattsAPI } from './wattsAPI.js';
import { WattsAuth, describeError } from './wattsAuth.js';
import { join } from 'node:path';

export class WattsThermostatPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  private readonly accessories: PlatformAccessory[] = [];
  public readonly wattsAPI!: WattsAPI;
  private configured = false;

  constructor(
    public readonly log: Logger,
    public readonly config: PlatformConfig,
    public readonly api: API,
  ) {
    this.Service = this.api.hap.Service;
    this.Characteristic = this.api.hap.Characteristic;
    
    if (!config.email || !config.password) {
      this.log.error('Please set "email" and "password" (your Watts Home account) in the plugin configuration.');
      return;
    }

    const auth = new WattsAuth(
      String(config.email).trim(),
      String(config.password),
      join(this.api.user.storagePath(), 'homebridge-watts-thermostat-auth.json'),
      log,
      config.clientId || undefined,
      config.refreshToken || undefined,
    );
    this.wattsAPI = new WattsAPI(auth, config.apiBaseUrl);
    this.configured = true;

    this.api.on('didFinishLaunching', () => {
      this.discoverDevices();
    });
  }

  configureAccessory(accessory: PlatformAccessory) {
    this.accessories.push(accessory);
  }

  async discoverDevices() {
    if (!this.configured) {
      return;
    }
    try {
      await this.wattsAPI.authenticate();
      const userInfo = await this.wattsAPI.getUserInfo();
      const devices = userInfo.body.defaultLocationDevices;
      const locationId = userInfo.body.defaultLocationId;

      const currentUuids = new Set<string>();

      for (const device of devices) {
        const uuid = this.api.hap.uuid.generate(device.deviceId);
        currentUuids.add(uuid);
        const existingAccessory = this.accessories.find(accessory => accessory.UUID === uuid);

        if (existingAccessory) {
          this.log.info('Restoring existing accessory from cache:', existingAccessory.displayName);
          existingAccessory.context.locationId = locationId;
          new WattsThermostatAccessory(this, existingAccessory);
        } else {
          this.log.info('Adding new accessory:', device.name);
          const accessory = new this.api.platformAccessory(device.name, uuid);
          accessory.context.device = device;
          accessory.context.locationId = locationId;
          new WattsThermostatAccessory(this, accessory);
          this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        }
      }

      // Forget thermostats that were removed from the Watts account.
      const stale = this.accessories.filter(accessory => !currentUuids.has(accessory.UUID));
      if (Array.isArray(devices) && stale.length > 0) {
        this.log.info('Removing accessories no longer in the Watts account:', stale.map(a => a.displayName).join(', '));
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      }
    } catch (error) {
      this.log.error(`Error discovering devices: ${describeError(error)}`);
    }
  }
}
