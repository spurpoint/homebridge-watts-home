# Development

Notes for working on `homebridge-watts-thermostat`. For using the plugin, see [README.md](README.md).

## Requirements

- Node.js 18.20, 20.18 or 22.10 or newer
- A Watts Home account with at least one thermostat (needed for live testing only; the automated tests use simulated responses)

## Project layout

| Path | What it does |
|---|---|
| `src/index.ts` | Registers the `WattsThermostat` platform with Homebridge |
| `src/platform.ts` | Signs in, finds the thermostats, creates and removes accessories |
| `src/platformAccessory.ts` | One HomeKit Thermostat tile per device: reads, writes, error reporting |
| `src/thermostatState.ts` | Pure conversion from the Watts `data` block to HomeKit values (units, sensors, mode, rounding) |
| `src/wattsAuth.ts` | Signs in to Watts (Azure B2C, Authorization Code + PKCE), stores and refreshes the token |
| `src/wattsAPI.ts` | The Watts REST calls (`/User`, `/Location/{id}/Devices`, `PATCH /Device/{id}`) |
| `config.schema.json` | The settings form in the Homebridge UI |
| `test/` | Automated tests (Node's built-in test runner) |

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

`npm run watch` builds, links the plugin, and restarts a Homebridge instance in debug mode whenever `src/` changes. It uses your normal `~/.homebridge` config, so put a `WattsThermostat` entry there first.

### On another machine (a NAS, a Raspberry Pi, a Docker host)

1. Build the package file on your machine:

   ```bash
   npm pack
   ```

   This creates `homebridge-watts-thermostat-<version>.tgz`.

2. Copy it to the Homebridge machine, into the folder that holds Homebridge's `package.json` and `node_modules` (on a Synology package install that is usually `/volume1/homebridge`):

   Using Synology UI: Use File Station to copy into the /volume1/homebridge/ folder

   Using CLI from local development machine:
   ```bash
   scp homebridge-watts-thermostat-<version>.tgz USER@HOST:/volume1/homebridge/
   ```

   On a Synology, SSH must be enabled (Control Panel > Terminal & SNMP) and the user must be in the **administrators** group. DSM's two-factor code applies to the web interface, not SSH. If `scp` fails with `subsystem request failed`, enable SFTP (Control Panel > File Services > FTP) or add `-O` to the `scp` command.

3. In the Homebridge terminal (or over SSH), install the file:

   ```bash
   cd /volume1/homebridge && npm --prefix . add ./homebridge-watts-thermostat-<version>.tgz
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

After a restart you should not see the sign-in lines again, because the saved token (`homebridge-watts-thermostat-auth.json` in the Homebridge storage folder) is reused. Run Homebridge with `-D` for debug output.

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

1. Update `version` in `package.json` and add a short note to the release description.
2. Make sure the working tree is clean, then run `npm run lint` and `npm test`.
3. Check what will be published (`dist/`, `config.schema.json`, `LICENSE`, `README.md`, `package.json`):

   ```bash
   npm pack --dry-run
   ```

4. Publish (this asks for your npm one-time code):

   ```bash
   npm publish
   ```

5. Tag the release in git (`v<version>`) and create a GitHub release.

`prepublishOnly` runs lint and the tests, so a failing check stops the publish.
