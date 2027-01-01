import axios from 'axios';
import { REQUEST_TIMEOUT_MS } from './settings.js';
import { WattsAuth } from './wattsAuth.js';

/** Watts has moved this before; it can be overridden with `apiBaseUrl` in the config. */
export const DEFAULT_API_URL = 'https://home.watts.com/api';

/** Seconds of reuse for the device list, so several thermostats don't each trigger a request. */
const LOCATION_CACHE_MS = 5000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface WattsDevice { deviceId: string; isConnected?: boolean; data?: any; [key: string]: unknown }

interface DeviceSettings {
  Settings: {
    Mode?: string;
    HeatHold?: number;
    /** tekmar setpoints. */
    Heat?: number;
    Cool?: number;
  };
}

export class WattsAPI {
  private readonly baseUrl: string;
  private readonly locationCache = new Map<string, { at: number; devices: WattsDevice[] }>();

  constructor(
    private readonly auth: WattsAuth,
    baseUrl?: string,
    private readonly timeout = REQUEST_TIMEOUT_MS,
  ) {
    this.baseUrl = (baseUrl || DEFAULT_API_URL).replace(/\/+$/, '');
  }

  private async authHeaders() {
    return {
      'Authorization': `Bearer ${await this.auth.getAccessToken()}`,
      'Api-Version': '2.0',
      'Accept': '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'User-Agent': 'Watts%20Home/46817 CFNetwork/1498.700.2 Darwin/23.6.0',
      'Content-Type': 'application/json; charset=utf-8',
    };
  }

  private async requestOptions() {
    return { headers: await this.authHeaders(), timeout: this.timeout };
  }

  /** Make sure we can sign in (logs in or refreshes). Throws a readable error on failure. */
  async authenticate() {
    await this.auth.getAccessToken();
  }

  async getUserInfo() {
    const response = await axios.get(`${this.baseUrl}/User`, await this.requestOptions());
    return response.data;
  }

  /** All devices (with live `data`) at a location. This is the call the Watts Home app itself uses. */
  async getLocationDevices(locationId: string): Promise<WattsDevice[]> {
    const cached = this.locationCache.get(locationId);
    if (cached && Date.now() - cached.at < LOCATION_CACHE_MS) {
      return cached.devices;
    }
    const request = axios.get(`${this.baseUrl}/Location/${locationId}/Devices`, await this.requestOptions())
      .then(response => (response.data?.body ?? []) as WattsDevice[]);
    // Cache the promise's result; thermostats at the same location share one request.
    const devices = await request;
    this.locationCache.set(locationId, { at: Date.now(), devices });
    return devices;
  }

  async getDevice(locationId: string, deviceId: string): Promise<WattsDevice | undefined> {
    const devices = await this.getLocationDevices(locationId);
    return devices.find(device => device.deviceId === deviceId);
  }

  async updateDeviceSettings(deviceId: string, settings: DeviceSettings) {
    const response = await axios.patch(
      `${this.baseUrl}/Device/${deviceId}`,
      settings,
      await this.requestOptions(),
    );
    // The next read must see the change, not a cached copy.
    this.locationCache.clear();
    return response.data;
  }
}
