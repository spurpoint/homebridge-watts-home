## Homebridge Watts Home 0.2.1

### What's changed

- **Node.js 22, 24 and 26 are now the supported versions.** Node.js 18 and 20 are no longer supported. If you are still on one of them, update Node.js before upgrading the plugin.
- **A problem with one device no longer affects the others.** If a single thermostat can't be set up, the plugin logs which one and carries on with the rest.

No changes to settings, sign-in, or how your thermostats appear in Home.

### Install or upgrade

In the Homebridge UI, open **Plugins**, find **Watts Home**, and click **Update**. Or from a terminal:

```bash
npm install -g homebridge-watts-home
```

Please report problems at <https://github.com/spurpoint/homebridge-watts-home/issues>.
