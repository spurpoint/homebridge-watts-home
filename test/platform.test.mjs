import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import hap from '@homebridge/hap-nodejs';
import { WattsHomePlatform } from '../dist/platform.js';
import { WattsCredentialsError } from '../dist/wattsAuth.js';
import { sampleDevice } from './helpers.mjs';

class FakeAccessory extends hap.Accessory {
  constructor(name, uuid) {
    super(name, uuid);
    this.context = {};
  }
}

const sunstat = { deviceId: 'dev-sun', name: 'Master Bathroom', deviceModel: { modelNumber: 'SunstatCorePlus', deviceType: { name: 'Thermostat' } } };
const tekmar = { deviceId: 'dev-tek', name: 'Garage', deviceModel: { modelNumber: 'tekmar 561', deviceType: { name: 'Thermostat' } } };

async function run({ devices, cached = [], config = {}, breakDevice, userInfo, authenticate }) {
  const directory = mkdtempSync(join(tmpdir(), 'watts-platform-'));
  const handlers = {};
  const registered = [];
  const unregistered = [];
  const logs = [];
  const log = Object.assign((...args) => logs.push(args.join(' ')), {
    info: (...args) => logs.push(`INFO ${args.join(' ')}`),
    warn: (...args) => logs.push(`WARN ${args.join(' ')}`),
    error: (...args) => logs.push(`ERR ${args.join(' ')}`),
  });
  const api = {
    hap,
    user: { storagePath: () => directory },
    platformAccessory: FakeAccessory,
    on: (event, callback) => {
      (handlers[event] ??= []).push(callback);
    },
    registerPlatformAccessories: (_plugin, _platform, accessories) => registered.push(...accessories),
    unregisterPlatformAccessories: (_plugin, _platform, accessories) => unregistered.push(...accessories),
  };
  const platform = new WattsHomePlatform(log, { email: 'me@example.com', password: 'pw', ...config }, api);
  platform.retryDelayMs = 5;
  platform.wattsAPI = {
    authenticate: authenticate ?? (async () => undefined),
    getUserInfo: userInfo ?? (async () => ({ body: { defaultLocationId: 'loc', defaultLocationDevices: devices } })),
    getLocationDevices: async () => devices.map(device => ({ ...device, data: sampleDevice().data })),
    getDevice: async () => sampleDevice(),
  };
  if (breakDevice) {
    const original = platform.api.platformAccessory;
    platform.api.platformAccessory = class extends original {
      constructor(name, uuid) {
        if (name === breakDevice) {
          throw new Error('boom');
        }
        super(name, uuid);
      }
    };
  }
  for (const accessory of cached) {
    platform.configureAccessory(accessory);
  }
  await platform.discoverDevices();
  await sleep(30);
  handlers.shutdown?.forEach(callback => callback());
  rmSync(directory, { recursive: true, force: true });
  return { registered, unregistered, logs };
}

test('adds supported devices and skips unsupported ones with a clear message', async () => {
  const { registered, logs } = await run({ devices: [sunstat, tekmar] });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].context.device.deviceId, 'dev-sun');
  const warning = logs.find(line => line.includes('Skipping "Garage"'));
  assert.ok(warning, 'a warning names the skipped device');
  assert.match(warning, /tekmar 561 \(Thermostat\) is not supported yet/);
  assert.match(warning, /Log device details/);
});

test('says so when nothing in the account is supported', async () => {
  const { registered, logs } = await run({ devices: [tekmar] });
  assert.equal(registered.length, 0);
  assert.ok(logs.some(line => line.includes('None of the devices')));
});

test('removes a cached accessory whose device is now unsupported or gone', async () => {
  const stale = new FakeAccessory('Garage', hap.uuid.generate('dev-tek'));
  stale.context = { device: tekmar };
  const { unregistered } = await run({ devices: [sunstat, tekmar], cached: [stale] });
  assert.deepEqual(unregistered.map(accessory => accessory.displayName), ['Garage']);
});

test('logs redacted device details only when asked', async () => {
  const off = await run({ devices: [sunstat] });
  assert.ok(!off.logs.some(line => line.includes('Device details')));

  const on = await run({ devices: [sunstat], config: { logDeviceDiagnostics: true } });
  const details = on.logs.find(line => line.includes('Device details'));
  assert.ok(details);
  assert.ok(details.includes('SunstatCorePlus'));
  assert.ok(!details.includes('Master Bathroom') && !details.includes('dev-sun'));
});

test('asks for credentials when none are configured', () => {
  const logs = [];
  const log = Object.assign(() => undefined, { info: () => undefined, warn: () => undefined, error: message => logs.push(message) });
  new WattsHomePlatform(log, {}, { hap, on: () => undefined, user: { storagePath: () => tmpdir() } });
  assert.ok(logs.some(line => /email.*password/.test(line)));
});

test('one device that fails to set up does not stop the others', async () => {
  const second = { ...sunstat, deviceId: 'dev-sun-2', name: 'Guest Bathroom' };
  const { registered, logs } = await run({ devices: [sunstat, second], breakDevice: 'Master Bathroom' });
  assert.deepEqual(registered.map(accessory => accessory.displayName), ['Guest Bathroom']);
  assert.ok(logs.some(line => line.includes('Could not set up "Master Bathroom"') && line.includes('boom')));
});

const cachedSunstat = () => {
  const accessory = new FakeAccessory('Master Bathroom', hap.uuid.generate('dev-sun'));
  accessory.context = { device: sunstat };
  return accessory;
};
const reply = devices => ({ body: { defaultLocationId: 'loc', defaultLocationDevices: devices } });

test('keeps cached thermostats when the reply has no device list, then retries', async () => {
  for (const broken of [{ body: {} }, { body: { defaultLocationDevices: null } }, {}]) {
    let calls = 0;
    const { unregistered, logs } = await run({
      devices: [sunstat],
      cached: [cachedSunstat()],
      userInfo: async () => (++calls === 1 ? broken : reply([sunstat])),
    });
    assert.equal(unregistered.length, 0);
    assert.equal(calls, 2);
    assert.ok(logs.some(line => line.includes('did not return a device list')));
    assert.ok(logs.some(line => line.includes('Restoring')));
  }
});

test('an empty device list still removes thermostats', async () => {
  const { unregistered } = await run({ devices: [], cached: [cachedSunstat()] });
  assert.equal(unregistered.length, 1);
});

test('retries start-up until Watts is reachable', async () => {
  let calls = 0;
  const { registered, logs } = await run({
    devices: [sunstat],
    authenticate: async () => {
      if (++calls < 3) {
        throw new Error('network down');
      }
    },
  });
  assert.equal(registered.length, 1);
  assert.equal(calls, 3);
  assert.equal(logs.filter(line => line.includes('Trying again')).length, 2);
});

test('does not retry a refused password', async () => {
  let calls = 0;
  const { logs } = await run({
    devices: [sunstat],
    authenticate: async () => {
      calls++;
      throw new WattsCredentialsError('Watts rejected the email/password: nope.');
    },
  });
  assert.equal(calls, 1);
  assert.ok(logs.some(line => line.includes('restart Homebridge')));
});
