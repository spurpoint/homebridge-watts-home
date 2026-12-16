# Homebridge Watts Thermostat

This plugin provides Homebridge functionality to control some Watts Thermostats. It was developed and tested with SunStat Core Plus for a heated floor.

[![Build and Lint](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/build.yml/badge.svg)](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/build.yml)
[![CodeQL](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/codeql-analysis.yml/badge.svg)](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/codeql-analysis.yml)

[![verified-by-homebridge](https://badgen.net/badge/homebridge/unverified)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
![Snyk Vulnerabilities for npm package](https://img.shields.io/snyk/vulnerabilities/npm/homebridge-watts-thermostat)
![npm](https://img.shields.io/npm/dm/homebridge-watts)


### Current device types

Tested and validated
- SunStat Command Plus: 

Untested, but may work:
- tekmar WiFi Setpoint Control 170.
- tekmar WiFi Thermostats 561, 562, 563, 564, 564B.
- tekmar WiFi Snow Melting Control 670 and 671.
- SunStat Connect Thermostat.
- SunStat Connect Plus.

### How it appears in HomeKit

Each thermostat is **one accessory with one Thermostat tile**:

- **Current temperature:** the sensor the thermostat actually controls to (floor or room, from the Watts `Target.Sensor` setting).
- **Target temperature:** whole degrees within the thermostat's own range, in the account's units. HomeKit converts for display.
- **Mode:** Off or Heat. Watts thermostats have no cooling or auto mode, so those are not offered. The mode shows what is *set*, not whether it is heating at this moment; "Heating" appears separately while the thermostat is calling for heat.
- **Offline or unreachable:** HomeKit shows "No Response" instead of old numbers, and a failed change is reported as failed.

The other sensor (room or floor, whichever the thermostat does not control to) is hidden by default so you get a single tile. Turn on **Also show the other temperature as a separate sensor** to add it as a linked temperature sensor. The Apple Home app may then show it as its own tile; apps such as Eve show it together with the thermostat.

Setting a temperature sets a hold (`HeatHold`) on the thermostat. If the thermostat has a schedule enabled, the next schedule event may change it again.

### Config

Use the same email and password you use in the Watts Home app:

```json
{
  "platforms": [
    {
      "platform": "WattsThermostat",
      "email": "you@example.com",
      "password": "your-watts-home-password"
    }
  ]
}
```

On first start the plugin signs in the same way the Watts Home app does (Azure AD B2C, OAuth2 Authorization Code + PKCE) and keeps the resulting refresh token in `homebridge-watts-thermostat-auth.json` in the Homebridge storage folder (readable only by the Homebridge user). The password is used again only if that token expires or is revoked.

Notes:

- Create the Watts account and add your thermostat in the Watts Home app first.
- If your account uses multi-factor authentication or shows a CAPTCHA at sign-in, automatic sign-in will not work.
- Three optional settings are not shown in the Homebridge UI. Add them to `config.json` by hand only if Watts changes something: `apiBaseUrl` (the API address, default `https://home.watts.com/api`), `clientId` (the app's client ID) and `refreshToken` (a token from a capture, used once as a starting token).
- If sign-in fails, the Homebridge log shows why (for example "Watts rejected the email/password"). Passwords and tokens are never logged.

### Advanced: inspecting the app's network traffic

You normally don't need this. It is useful if Watts changes something and the plugin stops working, for example if the API server moves (set the new address as `apiBaseUrl` in `config.json`) or the app's client ID changes (`clientId`). It can also be used to get a refresh token by hand, which can be entered as `refreshToken`.

You can capture the Watts Home app's traffic with `mitmproxy`:

https://medium.com/testvagrant/intercept-ios-android-network-calls-using-mitmproxy-4d3c94831f62

  1. Start `mitmproxy` in a terminal.
  2. Find the IP address of your computer on the Wi-Fi network (for example `192.168.1.20`).
  3. On the iPhone, open the settings for the connected Wi-Fi network:
     1. Set the HTTP proxy to Manual.
     2. Server: your computer's IP address.
     3. Port: `8080`.
  4. In Safari, go to `http://mitm.it` and install the certificate for your device. Then enable it under Settings > General > About > Certificate Trust Settings.
  5. Fully close and reopen the Watts Home app, and log in.
  6. In `mitmproxy`, look at the requests:
     - **Login:** requests to `login.watts.io`. The `client_id` is in the request, and the `refresh_token` is in the response of the `/token` call.
     - **API:** requests to any other host (for example `GET /api/User`). The host and path give you `apiBaseUrl`.
  7. When you are done, turn the Wi-Fi proxy back off on the iPhone.

The captured requests and responses contain your tokens, name, email address and device IDs. Don't commit them to the repository or post them publicly.
