# Changelog

All releases of Homebridge Watts Home, newest first.

## 0.3.0-beta.1

Beta release.

- **Temperature changes on tekmar now use the right setting.** `0.3.0-beta.0` sent the SunStat name for the heating temperature. The beta now sends `Heat` and `Cool`. Cooling has not been confirmed yet.
- **Covers tekmar 561, 562, 563 and 564B** as well as the 564. Only 564 data has been seen, so the others are untested. Heat-only models get no cooling controls.
- **The log now says whether a tekmar change was applied.** Look for "applied" or "did NOT apply" after changing a temperature or mode, and include those lines in [issue #1](https://github.com/spurpoint/homebridge-watts-home/issues/1).

## 0.3.0-beta.0

Beta release. Includes the 0.2.5 changes below.

- **Experimental support for the tekmar 564 thermostat:** Off, Heat, Cool and Auto, current temperature and humidity. It has not been confirmed on a real thermostat yet. Changing the cooling temperature in particular is untested. Please report what works in [issue #1](https://github.com/spurpoint/homebridge-watts-home/issues/1).
- The fan and outdoor sensor are not shown yet. SunStat thermostats work as before.

## 0.2.5

- **New settings for when Watts moves its service:** `clientId`, `authPolicy` and `apiBaseUrl` can be set in `config.json`. They are not shown in the settings form, and you don't need them normally. See the README.
- **A Name field in the settings form.** It sets the tag on the plugin's log lines, which Homebridge's **Plugin Logs** uses. If Plugin Logs is empty, save the settings and restart Homebridge.
- `apiBaseUrl` must now start with `https://`.

## 0.2.4

- **Start-up now retries.** If Watts or your internet connection is down when Homebridge starts, the plugin tries again (after 30 seconds, then less often, up to every 5 minutes) instead of waiting for a restart.
- **Thermostats are no longer removed by a faulty reply.** If Watts answers without a device list, your thermostats stay in Home.
- **Web requests now time out** after 30 seconds, so one stuck request can't hold everything up.
- **A refused password is not sent again** until Homebridge restarts, to avoid locking your Watts account.

## 0.2.3

- Updated the plugin description and the text at the top of the settings screen.
- Fixed the automated build, which began failing after a dependency update, and added a lockfile so builds use known versions.

No changes to how the plugin works, signs in, or shows your thermostats in Home.

## 0.2.2

- Declares HomeKit (HAP) support in the package keywords, so Homebridge can identify how the plugin publishes accessories.
- Tidies the settings schema: required fields (email and password) are now listed the standard way, and a plugin name field is included.

No changes to how the plugin works, signs in, or shows your thermostats in Home.

## 0.2.1

- **Node.js 22, 24 and 26 are now the supported versions.** Node.js 18 and 20 are no longer supported. If you are still on one of them, update Node.js before upgrading the plugin.
- **A problem with one device no longer affects the others.** If a single thermostat can't be set up, the plugin logs which one and carries on with the rest.

No changes to settings, sign-in, or how your thermostats appear in Home.

## 0.2.0

First release of a Homebridge plugin for **Watts Home** devices. It supports **SunStat floor-heating thermostats**, which appear in Apple Home as a single Thermostat tile. Support for other Watts Home products is planned.

### Features

- **Sign in with your Watts Home email and password.** There's nothing else to set up. The password is only used to sign in, and the plugin then keeps a refresh token in the Homebridge storage folder.
- **One Thermostat tile per SunStat thermostat,** showing the current temperature, target temperature, and heating state.
- **Set the target temperature and turn heating on or off** from the Home app, Siri, or automations.
- **Follows your device's settings:** the sensor it controls to (floor or room), its temperature range, and Fahrenheit or Celsius.
- **Optional second sensor.** Turn on "Also show the other temperature as a separate sensor" to add the room or floor temperature as a linked sensor.
- **Reports problems to HomeKit.** An offline thermostat or a failed change shows "No Response" instead of stale values.

### Good to know

- Tested with a **SunStat Core Plus** (discontinued). The SunStat Command Plus, Connect and Connect Plus are recognised but untested. tekmar thermostats and controls are not supported yet: they are skipped, with a message in the log.
- To ask for support for another product, turn on **Log device details** in the settings and include the output in an issue. Names, IDs and addresses are removed from it.
- Devices in your account's default location are used. Other locations are not included yet.
- Accounts that require multi-factor authentication or show a CAPTCHA at sign-in aren't supported.
- Setting a temperature sets a hold on the thermostat. If its schedule is on, the next schedule event may change it again.
- This is an **unofficial** plugin, not affiliated with or endorsed by Watts. It uses the same cloud service as the Watts Home app, so a change on Watts' side may require a plugin update.
