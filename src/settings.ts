/**
 * The platform name users put in config.json (`"platform": "WattsHome"`).
 */
export const PLATFORM_NAME = 'WattsHome';

/**
 * Must match the `name` in package.json.
 */
export const PLUGIN_NAME = 'homebridge-watts-home';

/** Give up on a web request after this long, so one stuck request cannot hold everything up. */
export const REQUEST_TIMEOUT_MS = 30_000;
