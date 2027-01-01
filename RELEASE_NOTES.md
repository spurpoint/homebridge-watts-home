## Homebridge Watts Home 0.3.0-beta.0

This is a **beta** for testing tekmar 564 support. If you only use SunStat thermostats, you don't need it.

### What's changed

- **Experimental support for the tekmar 564 thermostat:** Off, Heat, Cool and Auto, current temperature and humidity. It has not been confirmed on a real thermostat yet. Changing the cooling temperature in particular is untested. Please report what works in [issue #1](https://github.com/spurpoint/homebridge-watts-home/issues/1).
- The fan and outdoor sensor are not shown yet. SunStat thermostats work as before.
- Also includes the 0.2.5 changes: a Name field in the settings form, and optional `config.json` settings for when Watts moves its service.

### Install the beta

```bash
npm install -g homebridge-watts-home@beta
```

Please report problems at <https://github.com/spurpoint/homebridge-watts-home/issues>.
