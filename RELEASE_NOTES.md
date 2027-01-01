## Homebridge Watts Home 0.2.5

### What's changed

- **New settings for when Watts moves its service:** `clientId`, `authPolicy` and `apiBaseUrl` can be set in `config.json`. They are not shown in the settings form, and you don't need them normally. See the README.
- **A Name field in the settings form.** It sets the tag on the plugin's log lines, which Homebridge's **Plugin Logs** uses. If Plugin Logs is empty, save the settings and restart Homebridge.
- `apiBaseUrl` must now start with `https://`.

### Install or upgrade

In the Homebridge UI, open **Plugins**, find **Watts Home**, and click **Update**. Or from a terminal:

```bash
npm install -g homebridge-watts-home
```

Please report problems at <https://github.com/spurpoint/homebridge-watts-home/issues>.
