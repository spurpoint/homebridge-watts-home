import axios from 'axios';
import { Logger } from 'homebridge';

interface DeviceSettings {
  Settings: {
    Mode?: 'Heat' | 'Off';
    HeatHold?: number;
  };
}

export class WattsAPI {
  private baseUrl = 'https://wattsresiiotapiawp02.azurewebsites.net/api';
  private authUrl = 'https://login.watts.io/tfp/wattsb2cap02.onmicrosoft.com/B2C_1A_UnifiedSignUpOrSignIn/oauth2/v2.0/token';
  private accessToken: string | null = null;
  private tokenExpiresAt: number = 0;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private refreshToken: string,
    private readonly log: Logger,
  ) {}

  private get headers() {
    return {
      'Authorization': `Bearer ${this.accessToken}`,
      'Api-Version': '2.0',
      'Accept': '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'User-Agent': 'Watts%20Home/46817 CFNetwork/1498.700.2 Darwin/23.6.0',
      'Content-Type': 'application/json; charset=utf-8',
    };
  }

  async refreshAuthToken() {
    try {
      const response = await axios.post(this.authUrl, 
        new URLSearchParams({
          client_id: this.clientId,
          scope: 'https://wattsb2cap02.onmicrosoft.com/wattsapiresi/manage offline_access openid profile',
          grant_type: 'refresh_token',
          refresh_token: this.refreshToken,
        }), {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        },
      );

      this.accessToken = response.data.access_token;
      this.refreshToken = response.data.refresh_token;
      this.tokenExpiresAt = Date.now() + (response.data.expires_in * 1000);
      
      return response.data;
    } catch (error) {
      this.log.error('Error refreshing auth token:', error);
      throw error;
    }
  }

  private async ensureAuth() {
    if (!this.accessToken || Date.now() >= this.tokenExpiresAt) {
      await this.refreshAuthToken();
    }
  }

  async getUserInfo() {
    await this.ensureAuth();
    const response = await axios.get(`${this.baseUrl}/User`, { headers: this.headers });
    return response.data;
  }

  async getDeviceInfo(deviceId: string) {
    await this.ensureAuth();
    const response = await axios.get(`${this.baseUrl}/Device/${deviceId}`, { headers: this.headers });
    return response.data;
  }

  async updateDeviceSettings(deviceId: string, settings: DeviceSettings) {
    await this.ensureAuth();
    const response = await axios.patch(
      `${this.baseUrl}/Device/${deviceId}`,
      settings,
      { headers: this.headers },
    );
    return response.data;
  }
}