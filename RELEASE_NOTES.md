## Homebridge Watts Home 0.3.0-beta.1

This is a **beta** for testing tekmar 56x support. If you only use SunStat thermostats, you don't need it.

### What's changed

- **Temperature changes on tekmar now use the right setting.** `0.3.0-beta.0` sent the SunStat name for the heating temperature. The beta now sends `Heat` and `Cool`. Cooling has not been confirmed yet.
- **Covers tekmar 561, 562, 563 and 564B** as well as the 564. Only 564 data has been seen, so the others are untested. Heat-only models get no cooling controls.
- **The log now says whether a tekmar change was applied.** Look for "applied" or "did NOT apply" after changing a temperature or mode, and include those lines in [issue #1](https://github.com/spurpoint/homebridge-watts-home/issues/1).

### Install the beta

```bash
npm install -g homebridge-watts-home@beta
```

Please report problems at <https://github.com/spurpoint/homebridge-watts-home/issues>.
