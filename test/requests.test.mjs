import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import axios from 'axios';
import { REQUEST_TIMEOUT_MS } from '../dist/settings.js';
import { WattsAPI } from '../dist/wattsAPI.js';
import { WattsAuth, WattsCredentialsError } from '../dist/wattsAuth.js';

const log = { info: () => undefined, warn: () => undefined, error: () => undefined };

test('API requests give up when the server never answers', async () => {
  const server = createServer(() => undefined);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const auth = { getAccessToken: async () => 'token' };
  const api = new WattsAPI(auth, `http://127.0.0.1:${server.address().port}`, 50);
  try {
    await assert.rejects(api.getUserInfo(), /timeout/);
    await assert.rejects(api.getLocationDevices('loc'), /timeout/);
    await assert.rejects(api.updateDeviceSettings('dev', { Settings: {} }), /timeout/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

/** Replace the network with a fake Watts sign-in and record every request. */
async function withSignIn(status, run) {
  const original = axios.defaults.adapter;
  const requests = [];
  const page = 'var SETTINGS = {"csrf":"c","transId":"t","api":"CombinedSigninAndSignup","hosts":{"tenant":"/t","policy":"p"}};\n'
    + '<input type="email" id="signInName"><input type="password" id="password">';
  axios.defaults.adapter = async config => {
    requests.push(config);
    const submit = config.url.includes('SelfAsserted');
    const data = submit ? JSON.stringify({ status: '400', message: 'Invalid password.' }) : page;
    return { data, status: submit ? status : 200, statusText: '', headers: {}, config };
  };
  const directory = mkdtempSync(join(tmpdir(), 'watts-auth-'));
  try {
    await run(new WattsAuth('me@example.com', 'pw', join(directory, 'auth.json'), log), requests);
  } finally {
    axios.defaults.adapter = original;
    rmSync(directory, { recursive: true, force: true });
  }
}
const submissions = requests => requests.filter(request => request.url.includes('SelfAsserted')).length;

test('a refused password is sent only once, and every sign-in request has a time limit', async () => {
  await withSignIn(200, async (auth, requests) => {
    await assert.rejects(auth.getAccessToken(), WattsCredentialsError);
    await assert.rejects(auth.getAccessToken(), WattsCredentialsError);
    assert.equal(submissions(requests), 1);
    assert.ok(requests.every(request => request.timeout === REQUEST_TIMEOUT_MS));
  });
});

test('a server fault during sign-in is not treated as a wrong password', async () => {
  await withSignIn(503, async (auth, requests) => {
    await assert.rejects(auth.getAccessToken(), error => !(error instanceof WattsCredentialsError));
    await assert.rejects(auth.getAccessToken());
    assert.equal(submissions(requests), 2);
  });
});
