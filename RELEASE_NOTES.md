## Homebridge Watts Home 0.2.4

### What's changed

- **Start-up now retries.** If Watts or your internet connection is down when Homebridge starts, the plugin tries again (after 30 seconds, then less often, up to every 5 minutes) instead of waiting for a restart.
- **Thermostats are no longer removed by a faulty reply.** If Watts answers without a device list, your thermostats stay in Home.
- **Web requests now time out** after 30 seconds, so one stuck request can't hold everything up.
- **A refused password is not sent again** until Homebridge restarts, to avoid locking your Watts account.

### Install or upgrade

In the Homebridge UI, open **Plugins**, find **Watts Home**, and click **Update**. Or from a terminal:

```bash
npm install -g homebridge-watts-home
```

Please report problems at <https://github.com/spurpoint/homebridge-watts-home/issues>.
