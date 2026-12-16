/**
 * Makes a device's data safe to paste into a bug report: names, IDs, addresses and other text are
 * replaced with "<str>". Field names, numbers, and a short list of harmless settings words
 * (model, mode and state names) are kept, which is what is needed to add support for a new product.
 */

/** Text values under these keys are kept. */
const KEEP_TEXT = new Set([
  'modelNumber', 'brand', 'productGroup', 'deviceType', 'Op', 'Sub', 'Val', 'Enum', 'Sensor', 'Units', 'Status',
]);

/** These are removed entirely rather than just masked. */
const DROP = new Set(['deviceId', 'name', 'location', 'requestingUser', 'imageUrl', 'assignedIotHub', 'address']);

const MAX_KEPT_TEXT = 40;

export function redactDiagnostics(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) {
    return value.map(item => redactDiagnostics(item, key));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value)) {
      if (DROP.has(childKey) && !(key === 'deviceType' && childKey === 'name')) {
        result[childKey] = '<redacted>';
      } else if (key === 'deviceType' && childKey === 'name') {
        // The product category, for example "Thermostat".
        result[childKey] = typeof child === 'string' && child.length <= MAX_KEPT_TEXT ? child : '<str>';
      } else {
        result[childKey] = redactDiagnostics(child, childKey);
      }
    }
    return result;
  }
  if (typeof value === 'string') {
    return KEEP_TEXT.has(key) && value.length <= MAX_KEPT_TEXT ? value : '<str>';
  }
  return value;
}
