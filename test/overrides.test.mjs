import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { readOverrides } from '../dist/overrides.js';
import { WattsAuth } from '../dist/wattsAuth.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schema = JSON.parse(readFileSync(join(root, 'config.schema.json'), 'utf8'));

function read(config) {
  const logs = [];
  const log = { info: () => undefined, warn: line => logs.push(`WARN ${line}`), error: line => logs.push(`ERR ${line}`) };
  return { overrides: readOverrides(config, log), logs };
}

test('nothing is overridden or logged by default', () => {
  assert.deepEqual(read({ clientId: '', apiBaseUrl: '  ' }), { overrides: {}, logs: [] });
});

test('usable overrides are applied and announced', () => {
  const config = {
    clientId: '00000000-1111-2222-3333-444444444444',
    authPolicy: ' B2C_1A_New_Policy ',
    apiBaseUrl: 'https://example.watts.com/api',
  };
  const { overrides, logs } = read(config);
  assert.deepEqual(overrides, { ...config, authPolicy: 'B2C_1A_New_Policy' });
  assert.equal(logs.filter(line => line.startsWith('WARN')).length, 3);
});

test('unsafe or malformed overrides are ignored', () => {
  for (const config of [
    { apiBaseUrl: 'http://home.watts.com/api' },
    { apiBaseUrl: 'home.watts.com/api' },
    { authPolicy: '../../other' },
    { authPolicy: 'x?y=1' },
    { clientId: 'not-an-id' },
  ]) {
    const { overrides, logs } = read(config);
    assert.deepEqual(overrides, {}, JSON.stringify(config));
    assert.ok(logs[0].startsWith('ERR Ignoring'));
  }
});

test('the sign-in policy changes the address but not the host', async () => {
  const original = axios.defaults.adapter;
  let url;
  axios.defaults.adapter = async config => {
    url = config.url;
    return { data: { access_token: 'a', expires_in: 3600 }, status: 200, statusText: '', headers: {}, config };
  };
  try {
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
    await new WattsAuth('me@example.com', 'pw', join(root, 'no-such-dir', 'auth.json'), log, undefined, 'stored', 'B2C_1A_New').getAccessToken();
    assert.equal(url, 'https://login.watts.io/tfp/wattsb2cap02.onmicrosoft.com/B2C_1A_New/oauth2/v2.0/token');
  } finally {
    axios.defaults.adapter = original;
  }
});

test('override settings are in the schema, hidden from the form, and have no defaults', () => {
  for (const key of ['clientId', 'authPolicy', 'apiBaseUrl']) {
    assert.ok(schema.schema.properties[key], key);
    assert.equal(schema.schema.properties[key].default, undefined, key);
    assert.ok(!schema.layout.includes(key), key);
  }
  assert.ok(schema.layout.includes('name'));
});
