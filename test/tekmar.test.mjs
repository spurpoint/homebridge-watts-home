import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import hap from '@homebridge/hap-nodejs';
import { findHandler } from '../dist/devices/index.js';
import { parseTekmar } from '../dist/devices/tekmarState.js';
import { TekmarThermostatAccessory } from '../dist/devices/tekmarThermostat.js';
import { round1 } from './helpers.mjs';

const { Characteristic, Service } = hap;

/** The data posted in issue #1. */
const sample = (overrides = {}) => ({
  deviceId: 'dev-564',
  isConnected: true,
  data: {
    Sensors: { Room: { Val: 72, Status: 'Okay' }, Floor: { Val: 0, Status: 'Absent' }, RH: { Val: 43, Status: 'Okay' } },
    State: { Op: 'Off', Sub: 'None' },
    Mode: { Active: 1, Val: 'Heat', Enum: ['Off', 'Heat', 'Cool', 'Auto'] },
    Target: { Sensor: 'Room', Heat: 68, Cool: 100, Min: 40, Max: 100, Steps: 1 },
    Schedule: { HeatMin: 40, HeatMax: 95, CoolMin: 45, CoolMax: 100 },
    TempUnits: { Val: 'F' },
    ...overrides,
  },
});

test('only the 564 is claimed by the tekmar handler', () => {
  const find = modelNumber => findHandler({ deviceId: 'x', name: 'y', deviceModel: { modelNumber } })?.id;
  assert.equal(find('564'), 'tekmar-564');
  assert.equal(find('tekmar 564'), 'tekmar-564');
  for (const other of ['561', '562', '563', '564B', '670', '170']) {
    assert.equal(find(other), undefined, other);
  }
});

test('reads the 564 data, ignoring the absent floor sensor', () => {
  const state = parseTekmar(sample({ Target: { Sensor: 'Floor', Heat: 68 } }));
  assert.equal(state.currentC, undefined);
  const normal = parseTekmar(sample());
  assert.equal(normal.currentC, 22.2);
  assert.equal(normal.humidity, 43);
  assert.equal(normal.mode, 'heat');
  assert.deepEqual(Object.keys(normal.modeValues), ['off', 'heat', 'cool', 'auto']);
  assert.deepEqual(normal.heatRange, { min: 40, max: 95 });
  assert.deepEqual(normal.coolRange, { min: 45, max: 100 });
});

async function start(t, device = sample()) {
  const writes = [];
  const warnings = [];
  const accessory = new hap.Accessory('Sunroom', hap.uuid.generate('dev-564'));
  accessory.context = { device: { deviceId: 'dev-564', name: 'Sunroom', deviceModel: { modelNumber: '564' } }, locationId: 'loc' };
  accessory.on('characteristic-warning', warning => warnings.push(warning.message));
  const platform = {
    Service,
    Characteristic,
    config: {},
    api: { hap, on: () => undefined },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    wattsAPI: {
      getDevice: async () => device,
      updateDeviceSettings: async (id, body) => writes.push(body.Settings),
    },
  };
  const handler = new TekmarThermostatAccessory(platform, accessory);
  // Registered before any assertion, so a failing test can't leave the polling timer running.
  t.after(() => handler.stop());
  await sleep(20);
  const thermostat = accessory.getService(Service.Thermostat);
  const set = (type, value) => thermostat.getCharacteristic(type).handleSetRequest(value);
  const get = type => thermostat.getCharacteristic(type).handleGetRequest();
  return { handler, set, get, writes, warnings, thermostat };
}

test('shows temperature, humidity and all four modes without HomeKit warnings', async t => {
  const { get, warnings, thermostat } = await start(t);
  assert.equal(round1(await get(Characteristic.CurrentTemperature)), 22.2);
  assert.equal(await get(Characteristic.CurrentRelativeHumidity), 43);
  assert.equal(round1(await get(Characteristic.TargetTemperature)), 20);
  assert.equal(await get(Characteristic.TargetHeatingCoolingState), Characteristic.TargetHeatingCoolingState.HEAT);
  assert.deepEqual(thermostat.getCharacteristic(Characteristic.TargetHeatingCoolingState).props.validValues, [0, 1, 2, 3]);
  assert.deepEqual(warnings, []);
});

test('writes the setpoint that matches the mode', async t => {
  const { set, writes } = await start(t);
  await set(Characteristic.TargetTemperature, 21.1);
  await set(Characteristic.TargetHeatingCoolingState, Characteristic.TargetHeatingCoolingState.COOL);
  await set(Characteristic.TargetTemperature, 24.4);
  assert.deepEqual(writes, [{ HeatHold: 70 }, { Mode: 'Cool' }, { CoolHold: 76 }]);
});

test('a mode and temperature sent together use the new mode', async t => {
  const { set, writes } = await start(t);
  await Promise.all([
    set(Characteristic.TargetTemperature, 24.4),
    set(Characteristic.TargetHeatingCoolingState, Characteristic.TargetHeatingCoolingState.COOL),
  ]);
  assert.deepEqual(writes, [{ Mode: 'Cool' }, { CoolHold: 76 }]);
});

test('Auto uses the two thresholds, kept within each range', async t => {
  const { set, writes } = await start(t, sample({ Mode: { Val: 'Auto', Enum: ['Off', 'Heat', 'Cool', 'Auto'] } }));
  await set(Characteristic.HeatingThresholdTemperature, 20);
  await set(Characteristic.CoolingThresholdTemperature, 25);
  assert.deepEqual(writes, [{ HeatHold: 68 }, { CoolHold: 77 }]);
});
