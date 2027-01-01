# Homebridge Watts Home

[Homebridge](https://homebridge.io) plugin for **Watts Home** devices. It supports **SunStat floor-heating thermostats** and the **tekmar 564** WiFi thermostat (most likely 561, 562, 563 and 564B too), each shown in Apple Home as a single Thermostat tile. It signs in with the same email and password you use in the Watts Home app. Other Watts Home products (tekmar controls) are planned; the plugin is built so each product type can be added separately.

[![Build and Lint](https://github.com/spurpoint/homebridge-watts-home/actions/workflows/build.yml/badge.svg)](https://github.com/spurpoint/homebridge-watts-home/actions/workflows/build.yml)
[![npm](https://img.shields.io/npm/v/homebridge-watts-home)](https://www.npmjs.com/package/homebridge-watts-home)
![npm downloads](https://img.shields.io/npm/dm/homebridge-watts-home)
[![verified-by-homebridge](https://img.shields.io/badge/homebridge-verified-blueviolet?color=%23491F59&style=flat)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-spurpoint-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/spurpoint)

If this plugin is useful to you, you can [buy me a coffee](https://buymeacoffee.com/spurpoint).

> **Unofficial.** This project is not affiliated with, endorsed by, or supported by Watts. It uses the same cloud service as the Watts Home app, which Watts can change at any time, and that may stop the plugin from working until it is updated. Use it at your own risk.

### Installation

In the Homebridge UI, open **Plugins**, search for `homebridge-watts-home`, and click **Install**. Or from a terminal:

```bash
npm install -g homebridge-watts-home
```

Then open the plugin's **Settings**, enter your Watts Home email and password, and restart Homebridge.

### Supported devices

| Product | Status |
|---|---|
| SunStat Core Plus (discontinued) | **Tested.** Reports its model as `SunstatCorePlus`. |
| SunStat Command Plus, Connect, Connect Plus | **Untested.** Same SunStat family. The plugin recognises them by model name and expects the same data, so they may work. |
| tekmar WiFi Setpoint Control 170 | Not supported yet |
| tekmar WiFi Thermostat 564 | **Supported (new, in beta).** Built from an owner's data; changing settings is still being confirmed. |
| tekmar WiFi Thermostats 561, 562, 563, 564B | **Most likely supported.** Same family, expected to report the same data. Untested. |
| tekmar WiFi Snow Melting Controls 670, 671 | Not supported yet |

Devices that are not supported yet are detected and **skipped**, with a message in the Homebridge log naming the device and its model. They are never guessed at, because a wrong mapping could control heating equipment incorrectly.

**Want your device supported?** Turn on **Log device details** in the plugin settings and restart Homebridge. The log then shows each device's data with names, IDs and addresses removed. Copy that block into a [new issue](https://github.com/spurpoint/homebridge-watts-home/issues) together with the product name, and say whether you can test changes.

### How it appears in HomeKit

A **tekmar 56x** thermostat is one Thermostat tile with the current temperature, humidity and whichever modes it reports (a 564 offers Off, Heat, Cool and Auto; a heat-only model gets no cooling controls). In Auto, you set a heating and a cooling temperature. The fan and outdoor sensor are not shown yet.

What the models can do, and so what to expect in Home:

| Model | Heating / cooling | Humidity |
|---|---|---|
| 561 | Heat only | No |
| 562 | Heat and cool | No |
| 563, 564, 564B | Heat and cool, including heat pumps | Yes |

The plugin goes by what your thermostat reports, so the modes offered also depend on how it is set up.

After a change, the log says whether the thermostat **applied** it or **did NOT apply** it. Please include those lines when reporting a problem.


Each SunStat thermostat is **one accessory with one Thermostat tile**:

- **Current temperature:** the sensor the thermostat actually controls to (floor or room, from the Watts `Target.Sensor` setting).
- **Target temperature:** whole degrees within the thermostat's own range, in the account's units. HomeKit converts for display.
- **Mode:** Off or Heat. SunStat thermostats have no cooling or auto mode, so those are not offered. The mode shows what is *set*, not whether it is heating at this moment; "Heating" appears separately while the thermostat is calling for heat.
- **Offline or unreachable:** HomeKit shows "No Response" instead of old numbers, and a failed change is reported as failed.

The other sensor (room or floor, whichever the thermostat does not control to) is hidden by default so you get a single tile. Turn on **Also show the other temperature as a separate sensor** to add it as a linked temperature sensor. The Apple Home app may then show it as its own tile; apps such as Eve show it together with the thermostat.

On SunStat, setting a temperature sets a hold (`HeatHold`) on the thermostat. If the thermostat has a schedule enabled, the next schedule event may change it again.

### Config

Use the same email and password you use in the Watts Home app:

```json
{
  "platforms": [
    {
      "platform": "WattsHome",
      "name": "Watts Home",
      "email": "you@example.com",
      "password": "your-watts-home-password"
    }
  ]
}
```

On first start the plugin signs in the same way the Watts Home app does (Azure AD B2C, OAuth2 Authorization Code + PKCE) and keeps the resulting refresh token in `homebridge-watts-home-auth.json` in the Homebridge storage folder (readable only by the Homebridge user). The password is used again only if that token expires or is revoked.

Notes:

- Create the Watts account and add your thermostat in the Watts Home app first.
- The plugin needs Homebridge 1.8 or newer (or 2.0 beta) and Node.js 22.10, 24 or 26.
- Only one `WattsHome` entry is allowed in `config.json`.
- Devices in your account's default location are used. Devices in other Watts Home locations are not included yet.
- If your account uses multi-factor authentication or shows a CAPTCHA at sign-in, automatic sign-in will not work.
- If sign-in fails, the Homebridge log shows why (for example "Watts rejected the email/password"). Passwords and tokens are never logged.

#### If Watts changes its service

These settings are not shown in the Homebridge UI. Add them to the plugin's block in `config.json` **only if Watts has moved its service** and no plugin update is available yet, then restart Homebridge. Remove them once an update arrives.

| Setting | What it overrides | Rules |
|---|---|---|
| `apiBaseUrl` | The API address (built in: `https://home.watts.com/api`) | Must start with `https://`. Your access token is sent here, so only use an address you have confirmed is Watts'. |
| `clientId` | The sign-in client ID of the Watts Home app | An ID in the form `00000000-0000-0000-0000-000000000000` |
| `authPolicy` | The sign-in policy name (built in: `B2C_1A_Residential_UnifiedSignUpOrSignIn`) | Letters, numbers, `_` and `-` |

A value that breaks these rules is ignored, and the log says so. The sign-in server itself (`login.watts.io`) can't be changed, because your password is sent there. These settings help only when a value changes. If Watts changes how sign-in or the API works, the plugin needs an update.

### Troubleshooting

| Log message | What to do |
|---|---|
| `Watts rejected the email/password` | Check the email and password. The email must match the one on your Watts account exactly. |
| `did not finish the sign-in ... multi-factor` | The account needs an extra step (MFA, CAPTCHA or new terms). Sign in once with the Watts Home app, or use an account without MFA. |
| Thermostat shows "No Response" in Home | The thermostat is offline in the Watts Home app, or Watts is unreachable. Check the Homebridge log. |
| `HTTP 404` or `HTTP 403` on every request | Watts may have moved its API. See *Advanced* below, and please open an issue. |
| `... is not supported yet` | That product has no support yet. See *Supported devices* above for how to ask for it. |
| Thermostat missing after an upgrade | Remove the cached accessory in Homebridge (Settings > Remove Single Cached Accessory) and restart. |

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
     - **Sign-in policy:** the part of the `login.watts.io` address that starts with `B2C_1A_` gives you `authPolicy`.
     - **API:** requests to any other host (for example `GET /api/User`). The host and path give you `apiBaseUrl`.
  7. When you are done, turn the Wi-Fi proxy back off on the iPhone.

The captured requests and responses contain your tokens, name, email address and device IDs. Don't commit them to the repository or post them publicly.
