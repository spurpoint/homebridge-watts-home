## Homebridge Watts Home 0.2.2

### What's changed

- Declares HomeKit (HAP) support in the package keywords, so Homebridge can identify how the plugin publishes accessories.
- Tidies the settings schema: required fields (email and password) are now listed the standard way, and a plugin name field is included.

No changes to how the plugin works, signs in, or shows your thermostats in Home.

### Install or upgrade

In the Homebridge UI, open **Plugins**, find **Watts Home**, and click **Update**. Or from a terminal:

```bash
npm install -g homebridge-watts-home
```

Please report problems at <https://github.com/spurpoint/homebridge-watts-home/issues>.
