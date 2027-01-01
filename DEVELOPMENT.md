# Development

Notes for working on `homebridge-watts-home`. For using the plugin, see [README.md](README.md).

## Requirements

- Node.js 22.10, 24 or 26
- A Watts Home account with at least one thermostat (needed for live testing only; the automated tests use simulated responses)

## Project layout

| Path | What it does |
|---|---|
| `src/index.ts` | Registers the `WattsHome` platform with Homebridge |
| `src/platform.ts` | Signs in, lists the account's devices, picks a handler for each, creates and removes accessories |
| `src/devices/index.ts` | The list of device handlers, and the code that picks one for a device |
| `src/devices/types.ts` | The `DeviceHandler` interface |
| `src/devices/sunstatThermostat.ts` | SunStat floor-heating thermostats: one HomeKit Thermostat tile, reads, writes, error reporting |
| `src/devices/sunstatState.ts` | Pure conversion from a SunStat device's `data` block to HomeKit values (units, sensors, mode, rounding) |
| `src/devices/tekmarThermostat.ts`, `tekmarState.ts` | tekmar 56x: the device's modes and humidity, built from 564 data. Writes `Heat`/`Cool` (not SunStat's `HeatHold`); `Cool` is not yet confirmed, so each change is checked and logged |
| `src/diagnostics.ts` | Removes personal details from device data for the "Log device details" option |
| `src/wattsAuth.ts` | Signs in to Watts (Azure B2C, Authorization Code + PKCE), stores and refreshes the token |
| `src/overrides.ts` | Checks the optional `config.json` settings used if Watts moves its service |
| `src/wattsAPI.ts` | The Watts REST calls (`/User`, `/Location/{id}/Devices`, `PATCH /Device/{id}`) |
| `config.schema.json` | The settings form in the Homebridge UI |
| `test/` | Automated tests (Node's built-in test runner) |

## Adding support for a new product

Each kind of Watts device has a handler, so adding one doesn't touch the others.

1. Get real data first. Ask the owner to turn on **Log device details** and send the output. Don't guess how a product reports its data or what it should do in HomeKit.
2. Add `src/devices/<product>.ts` with a pure state converter (like `sunstatState.ts`), an accessory class, and an exported `DeviceHandler`: a `supports()` check on the model number or type, and a `create()` that builds the HomeKit services.
3. Register the handler in `src/devices/index.ts`.
4. Add tests with the owner's (redacted) data, and update the *Supported devices* table in the README.

Until a product has a handler, the plugin logs that it isn't supported and skips it.

## Build, lint and test

```bash
npm install
```

```bash
npm run lint
```

```bash
npm test
```

`npm test` builds first (`dist/`) and then runs everything in `test/`. The tests use a fake Watts server and the real HomeKit library objects, so they need no account and no network.

## Try a local build in Homebridge

### On your own machine

`npm run watch` builds, links the plugin, and restarts a Homebridge instance in debug mode whenever `src/` changes. It uses your normal `~/.homebridge` config, so put a `WattsHome` entry there first.

### On another machine (a NAS, a Raspberry Pi, a Docker host)

1. Build the package file on your machine:

   ```bash
   npm pack
   ```

   This creates `homebridge-watts-home-<version>.tgz`.

2. Copy it to the Homebridge machine, into the folder that holds Homebridge's `package.json` and `node_modules` (on a Synology package install that is usually `/volume1/homebridge`):

   Using Synology UI: Use File Station to copy into the /volume1/homebridge/ folder

   Using CLI from local development machine:
   ```bash
   scp homebridge-watts-home-<version>.tgz USER@HOST:/volume1/homebridge/
   ```

   On a Synology, SSH must be enabled (Control Panel > Terminal & SNMP) and the user must be in the **administrators** group. DSM's two-factor code applies to the web interface, not SSH. If `scp` fails with `subsystem request failed`, enable SFTP (Control Panel > File Services > FTP) or add `-O` to the `scp` command.

3. In the Homebridge terminal (or over SSH), install the file:

   ```bash
   cd /volume1/homebridge && npm --prefix . add ./homebridge-watts-home-<version>.tgz
   ```

   Do not use `hb-service add` for a local file: it installs from the npm registry by name and will fail with a 404 for an unpublished package. Do not unpack the file into `node_modules` by hand either, because that skips installing the dependency (`axios`). Leave the `.tgz` where it is. npm keeps a reference to it in `package.json`, and a plugin installed without that reference can be removed the next time another plugin is installed or updated.

4. Restart Homebridge.

### Installing a newer local build

npm can treat a package with an unchanged version number as already installed. Give each test build a new version, then pack and install again:

```bash
npm version prerelease --preid dev --no-git-tag-version
```

Before publishing, set `version` in `package.json` back to the real release number.

## What a healthy start looks like

In the Homebridge log:

```
Signing in to Watts Home...
Signed in to Watts Home.
Adding new accessory: <your thermostat>
```

After a restart you should not see the sign-in lines again, because the saved token (`homebridge-watts-home-auth.json` in the Homebridge storage folder) is reused. Run Homebridge with `-D` for debug output.

## How the sign-in works

Watts uses Azure AD B2C. The plugin does what the Watts Home app's login page does:

1. `GET /authorize` (with a PKCE challenge) returns the sign-in page and cookies.
2. `POST /SelfAsserted` submits the email and password.
3. `GET /api/<page>/confirmed` answers with a redirect to `msal<client_id>://auth?code=...`.
4. `POST /token` exchanges the code (and PKCE verifier) for an access token and a refresh token.

After that only the refresh token is used, and the password is sent again only if it is rejected. Passwords, codes and tokens are never logged; errors go through `describeError()` rather than logging raw HTTP errors.

If sign-in stops working, the page details (the `SETTINGS` block and the form field names) are the likely cause. The sign-in policy name is the `POLICY` constant at the top of `src/wattsAuth.ts`.

## If Watts changes something

The plugin depends on an undocumented service, so changes are expected from time to time. To see what the Watts Home app does now, capture its traffic with `mitmproxy`. The steps are in the README under *Advanced*. Things that have changed before:

- The API host (an old Azure address, now `home.watts.com`). It can be overridden with `apiBaseUrl` in `config.json`.
- The sign-in policy (now `B2C_1A_Residential_UnifiedSignUpOrSignIn`).
- Reading a device: the app lists devices with `GET /Location/{id}/Devices`.

Captured traffic contains tokens, your name, email and device IDs. Never commit it, and keep captures out of the repository. Treat any token that appeared in a capture as exposed once it is shared.

## Releasing

1. Update `version` in `package.json`, then update both notes files:
   - `RELEASE_NOTES.md` holds **only the latest release**. Replace its contents; it is used as the GitHub release description.
   - `CHANGELOG.md` holds the history. Add the new version at the top. The Homebridge UI reads this file from the installed package.
2. Make sure the working tree is clean, then run `npm run lint` and `npm test`.
3. Check what will be published (`dist/`, `config.schema.json`, `LICENSE`, `README.md`, `CHANGELOG.md`, `package.json`):

   ```bash
   npm pack --dry-run
   ```

4. Publish (this asks for your npm one-time code):

   ```bash
   npm publish
   ```

5. Publish from the npm account whose name you want shown. The Homebridge UI shows that account's name (for example `@spurpoint`) under the plugin's name, and takes the *Plugin Homepage* link from the published package. Both appear only after the package is on npm.
6. Tag the release in git (`v<version>`) and create a GitHub release with `RELEASE_NOTES.md` as its description.

`prepublishOnly` runs lint and the tests, so a failing check stops the publish.

### How the plugin is listed in the Homebridge UI

- The title is `displayName` in `package.json` ("Watts Home"). 
- The heart and donate window come from `funding` in `package.json`, but the UI only shows them for plugins on Homebridge's [verified list](https://github.com/homebridge/homebridge/wiki/Verified-Plugins).
