import { join } from 'node:path';
import { API, Characteristic, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig, Service } from 'homebridge';
import { describeDevice, findHandler } from './devices/index.js';
import type { DeviceHandler, WattsUserDevice } from './devices/index.js';
import { redactDiagnostics } from './diagnostics.js';
import { readOverrides } from './overrides.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { WattsAPI } from './wattsAPI.js';
import { WattsAuth, WattsCredentialsError, describeError } from './wattsAuth.js';

/** Wait before the first retry of a failed start-up; doubles each time up to the maximum. */
const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 5 * 60_000;

export class WattsHomePlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  private readonly accessories: PlatformAccessory[] = [];
  public readonly wattsAPI!: WattsAPI;
  private configured = false;
  private retryDelayMs = FIRST_RETRY_MS;
  private retryTimer?: NodeJS.Timeout;
  private shuttingDown = false;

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

    const overrides = readOverrides(config, log);
    const auth = new WattsAuth(
      String(config.email).trim(),
      String(config.password),
      join(this.api.user.storagePath(), 'homebridge-watts-home-auth.json'),
      log,
      overrides.clientId,
      config.refreshToken || undefined,
      overrides.authPolicy,
    );
    this.wattsAPI = new WattsAPI(auth, overrides.apiBaseUrl);
    this.configured = true;

    this.api.on('didFinishLaunching', () => {
      void this.discoverDevices();
    });
    this.api.on('shutdown', () => {
      this.shuttingDown = true;
      clearTimeout(this.retryTimer);
    });
  }

  configureAccessory(accessory: PlatformAccessory) {
    this.accessories.push(accessory);
  }

  async discoverDevices() {
    if (!this.configured || this.shuttingDown) {
      return;
    }

    let devices: WattsUserDevice[];
    let locationId: string;
    try {
      await this.wattsAPI.authenticate();
      const userInfo = await this.wattsAPI.getUserInfo();
      // A reply without a list is a fault, not an empty account: never remove accessories because of it.
      if (!Array.isArray(userInfo.body?.defaultLocationDevices)) {
        throw new Error('Watts did not return a device list');
      }
      devices = userInfo.body.defaultLocationDevices;
      locationId = userInfo.body.defaultLocationId;
    } catch (error) {
      this.handleDiscoveryFailure(error);
      return;
    }

    try {
      const currentUuids = new Set<string>();
      let skipped = 0;

      for (const device of devices) {
        const handler = findHandler(device);
        if (!handler) {
          skipped++;
          this.log.warn(
            `Skipping "${device.name}": ${describeDevice(device)} is not supported yet. `
            + 'Turn on "Log device details" in the plugin settings and include the output in an issue to ask for support.',
          );
          continue;
        }

        const uuid = this.api.hap.uuid.generate(device.deviceId);
        currentUuids.add(uuid);
        try {
          this.setUpDevice(handler, device, uuid, locationId);
        } catch (error) {
          // One misbehaving device must not stop the others from loading.
          this.log.error(`Could not set up "${device.name}": ${describeError(error)}`);
        }
      }

      if (skipped > 0 && skipped === devices.length) {
        this.log.warn('None of the devices in this Watts account are supported yet.');
      }

      if (this.config.logDeviceDiagnostics) {
        await this.logDiagnostics(locationId);
      }

      // Forget accessories for devices that were removed from the Watts account or are not supported.
      const stale = this.accessories.filter(accessory => !currentUuids.has(accessory.UUID));
      if (stale.length > 0) {
        this.log.info('Removing accessories that are no longer available:', stale.map(a => a.displayName).join(', '));
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      }
    } catch (error) {
      this.log.error(`Error discovering devices: ${describeError(error)}`);
    }
  }

  private handleDiscoveryFailure(error: unknown) {
    if (error instanceof WattsCredentialsError) {
      this.log.error(`${describeError(error)} Correct the email and password in the plugin settings, then restart Homebridge.`);
      return;
    }
    if (this.shuttingDown) {
      return;
    }
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(delay * 2, MAX_RETRY_MS);
    this.log.error(`Error discovering devices: ${describeError(error)}. Trying again in ${Math.round(delay / 1000)} seconds.`);
    this.retryTimer = setTimeout(() => void this.discoverDevices(), delay);
  }

  private setUpDevice(handler: DeviceHandler, device: WattsUserDevice, uuid: string, locationId: string) {
    const existingAccessory = this.accessories.find(accessory => accessory.UUID === uuid);

    if (existingAccessory) {
      this.log.info(`Restoring ${handler.description} from cache:`, existingAccessory.displayName);
      existingAccessory.context.locationId = locationId;
      handler.create(this, existingAccessory);
    } else {
      this.log.info(`Adding ${handler.description}:`, device.name);
      const accessory = new this.api.platformAccessory(device.name, uuid);
      accessory.context.device = device;
      accessory.context.locationId = locationId;
      handler.create(this, accessory);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    }
  }

  /** Print each device's data with personal details removed, for bug reports and support requests. */
  private async logDiagnostics(locationId: string) {
    try {
      const devices = await this.wattsAPI.getLocationDevices(locationId);
      for (const device of devices) {
        this.log.info(
          'Device details (names, IDs and addresses are removed; safe to include in an issue):\n'
          + JSON.stringify(redactDiagnostics(device), null, 2),
        );
      }
    } catch (error) {
      this.log.error(`Could not read device details: ${describeError(error)}`);
    }
  }
}
