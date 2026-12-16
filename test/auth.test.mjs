import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { URL, URLSearchParams } from 'node:url';
import axios from 'axios';
import { WattsAuth, parseCredentialFields, parseRedirect, parseSettings } from '../dist/wattsAuth.js';

const CLIENT = 'c832c38c-ce70-4ebc-83b6-b4548083ac90';
const HTML = `<html><script>//<![CDATA[
var SETTINGS = {"csrf":"CSRF123","transId":"StateProperties=abc_DEF-123","api":"CombinedSigninAndSignup",
"hosts":{"tenant":"/tfp/wattsb2cap02.onmicrosoft.com","policy":"B2C_1A_Residential_UnifiedSignUpOrSignIn"},
"x":"}; tricky { brace"};
//]]></script><form><input type="email" id="signInName" name="signInName"><input type="password" id="password" name="password"></form></html>`;

const response = (config, status, data, headers = {}) => ({ status, statusText: '', data, headers, config, request: {} });

let directory;
let originalAdapter;
let challenge;
let state;
let calls;
let refreshBad;
let refreshCount;
let logs;

const log = {
  info: message => logs.push(message),
  warn: message => logs.push(`WARN ${message}`),
  error: message => logs.push(`ERR ${message}`),
};

/** A stand-in for Azure B2C and the token endpoint. */
async function fakeServer(config) {
  const url = new URL(config.url);
  const headers = config.headers.toJSON ? config.headers.toJSON() : config.headers;
  calls.push(url.pathname.split('/').pop());

  if (url.pathname.endsWith('/oauth2/v2.0/authorize')) {
    challenge = url.searchParams.get('code_challenge');
    state = url.searchParams.get('state');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), `msal${CLIENT}://auth`);
    if (!headers.Cookie) {
      return response(config, 302, '', { location: url.pathname + url.search, 'set-cookie': ['x-ms-cpim-csrf=CSRF123; path=/; secure'] });
    }
    return response(config, 200, HTML, { 'set-cookie': ['x-ms-cpim-trans=T1; path=/'] });
  }
  if (url.pathname.endsWith('/SelfAsserted')) {
    assert.equal(headers['X-CSRF-TOKEN'], 'CSRF123');
    assert.match(headers.Cookie, /x-ms-cpim-csrf=CSRF123/);
    assert.match(headers.Cookie, /x-ms-cpim-trans=T1/);
    const body = new URLSearchParams(config.data);
    if (body.get('password') !== 'pw') {
      return response(config, 400, JSON.stringify({ status: '400', message: 'Your password is incorrect.' }));
    }
    assert.equal(body.get('signInName'), 'me@example.com');
    return response(config, 200, JSON.stringify({ status: '200' }));
  }
  if (url.pathname.endsWith('/confirmed')) {
    assert.equal(url.searchParams.get('csrf_token'), 'CSRF123');
    return response(config, 302, '', { location: `msal${CLIENT}://auth?code=CODE1&state=${state}` });
  }
  if (url.pathname.endsWith('/token')) {
    const body = new URLSearchParams(config.data);
    if (body.get('grant_type') === 'authorization_code') {
      assert.equal(body.get('code'), 'CODE1');
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge);
      return response(config, 200, { access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600 });
    }
    if (refreshBad) {
      const rejected = Object.assign(new Error('rejected'), {
        isAxiosError: true,
        response: response(config, 400, { error: 'invalid_grant', error_description: 'expired' }),
      });
      throw rejected;
    }
    refreshCount += 1;
    return response(config, 200, { access_token: `AT${refreshCount + 1}`, refresh_token: `RT${refreshCount + 1}`, expires_in: 3600 });
  }
  throw new Error(`unexpected request ${config.url}`);
}

before(() => {
  directory = mkdtempSync(join(tmpdir(), 'watts-auth-'));
  originalAdapter = axios.defaults.adapter;
  axios.defaults.adapter = fakeServer;
});

after(() => {
  axios.defaults.adapter = originalAdapter;
  rmSync(directory, { recursive: true, force: true });
});

beforeEach(() => {
  calls = [];
  logs = [];
  refreshBad = false;
  refreshCount = 0;
});

const newAuth = (email = 'me@example.com', password = 'pw', file = join(directory, 'auth.json')) => new WattsAuth(email, password, file, log);

test('parses the B2C page settings and form fields', () => {
  const settings = parseSettings(HTML);
  assert.equal(settings.csrf, 'CSRF123');
  assert.equal(settings.transId, 'StateProperties=abc_DEF-123');
  assert.equal(settings.api, 'CombinedSigninAndSignup');
  assert.deepEqual(parseCredentialFields(HTML), { userField: 'signInName', passwordField: 'password' });
  assert.deepEqual(
    parseCredentialFields('<input type="text" name="logonIdentifier"><input type="password" name="pw">'),
    { userField: 'logonIdentifier', passwordField: 'pw' },
  );
  assert.throws(() => parseSettings('<html>nothing</html>'), /SETTINGS/);
});

test('checks the redirect from the app scheme', () => {
  assert.equal(parseRedirect(`msal${CLIENT}://auth?code=XYZ&state=st`, 'st'), 'XYZ');
  assert.throws(() => parseRedirect(`msal${CLIENT}://auth?code=XYZ&state=bad`, 'st'), /state/);
  assert.throws(() => parseRedirect(`msal${CLIENT}://auth?error=access_denied`, 'st'), /access_denied/);
});

test('signs in with PKCE and keeps the refresh token private', async () => {
  const file = join(directory, 'login.json');
  const auth = newAuth('me@example.com', 'pw', file);
  assert.equal(await auth.getAccessToken(), 'AT1');
  assert.deepEqual(calls.filter(name => name !== 'authorize'), ['SelfAsserted', 'confirmed', 'token']);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).refreshToken, 'RT1');
  assert.equal(await auth.getAccessToken(), 'AT1');
  assert.ok(!logs.join('\n').includes('RT1'), 'secrets stay out of the log');
});

test('uses the saved refresh token on restart, without the password', async () => {
  const file = join(directory, 'restart.json');
  await newAuth('me@example.com', 'pw', file).getAccessToken();
  calls = [];
  assert.equal(await newAuth('me@example.com', 'pw', file).getAccessToken(), 'AT2');
  assert.deepEqual(calls, ['token']);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).refreshToken, 'RT2');
});

test('falls back to the password when the refresh token is rejected', async () => {
  const file = join(directory, 'fallback.json');
  await newAuth('me@example.com', 'pw', file).getAccessToken();
  refreshBad = true;
  assert.equal(await newAuth('me@example.com', 'pw', file).getAccessToken(), 'AT1');
  assert.ok(logs.some(line => /not accepted/.test(line)));
});

test('a wrong password gives a readable error', async () => {
  const auth = newAuth('me@example.com', 'wrong', join(directory, 'wrong.json'));
  await assert.rejects(auth.getAccessToken(), /Watts rejected the email\/password: Your password is incorrect/);
});

test('concurrent callers share one sign-in', async () => {
  const auth = newAuth('me@example.com', 'pw', join(directory, 'shared.json'));
  await Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken()]);
  assert.equal(calls.filter(name => name === 'SelfAsserted').length, 1);
});
