import type { Logger } from 'homebridge';

/**
 * Optional config.json settings for when Watts moves its service. None has a default in the settings schema,
 * so nothing is written into anyone's config and a plugin update with new values still takes effect.
 */
export interface Overrides {
  clientId?: string;
  authPolicy?: string;
  apiBaseUrl?: string;
}

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const RULES: Record<keyof Overrides, { valid: (value: string) => boolean; expected: string }> = {
  clientId: { valid: value => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value), expected: 'an ID like 00000000-0000-0000-0000-000000000000' },
  // Used as one part of the sign-in address, so nothing that could change the rest of it.
  authPolicy: { valid: value => /^[A-Za-z0-9_-]+$/.test(value), expected: 'letters, numbers, "_" and "-" only' },
  // The access token is sent here.
  apiBaseUrl: { valid: isHttpsUrl, expected: 'an https:// address' },
};

/** The overrides that are set and usable. Anything unusable is reported and ignored, leaving the built-in value. */
export function readOverrides(config: Record<string, unknown>, log: Logger): Overrides {
  const overrides: Overrides = {};
  for (const key of Object.keys(RULES) as (keyof Overrides)[]) {
    const value = String(config[key] ?? '').trim();
    if (!value) {
      continue;
    }
    if (RULES[key].valid(value)) {
      overrides[key] = value;
      log.warn(`Using "${key}" from config.json instead of the built-in value. Remove it unless Watts has changed its service.`);
    } else {
      log.error(`Ignoring "${key}" in config.json: expected ${RULES[key].expected}. Using the built-in value.`);
    }
  }
  return overrides;
}
