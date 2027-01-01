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

test('the 56x thermostats are claimed by the tekmar handler', () => {
  const find = modelNumber => findHandler({ deviceId: 'x', name: 'y', deviceModel: { modelNumber } })?.id;
  for (const model of ['561', '562', '563', '564', '564B', 'tekmar 564']) {
    assert.equal(find(model), 'tekmar-56x', model);
  }
  for (const other of ['565', '670', '671', '170']) {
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
  const logs = [];
  const accessory = new hap.Accessory('Sunroom', hap.uuid.generate('dev-564'));
  accessory.context = { device: { deviceId: 'dev-564', name: 'Sunroom', deviceModel: { modelNumber: '564' } }, locationId: 'loc' };
  accessory.on('characteristic-warning', warning => warnings.push(warning.message));
  const platform = {
    Service,
    Characteristic,
    config: {},
    api: { hap, on: () => undefined },
    log: { info: line => logs.push(line), warn: line => logs.push(`WARN ${line}`), error: () => undefined },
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
  return { handler, set, get, writes, warnings, thermostat, logs, device };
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
  assert.deepEqual(writes, [{ Heat: 70 }, { Mode: 'Cool' }, { Cool: 76 }]);
});

test('a mode and temperature sent together use the new mode', async t => {
  const { set, writes } = await start(t);
  await Promise.all([
    set(Characteristic.TargetTemperature, 24.4),
    set(Characteristic.TargetHeatingCoolingState, Characteristic.TargetHeatingCoolingState.COOL),
  ]);
  assert.deepEqual(writes, [{ Mode: 'Cool' }, { Cool: 76 }]);
});

test('Auto uses the two thresholds, kept within each range', async t => {
  const { set, writes } = await start(t, sample({ Mode: { Val: 'Auto', Enum: ['Off', 'Heat', 'Cool', 'Auto'] } }));
  await set(Characteristic.HeatingThresholdTemperature, 20);
  await set(Characteristic.CoolingThresholdTemperature, 25);
  assert.deepEqual(writes, [{ Heat: 68 }, { Cool: 77 }]);
});

test('a heat-only model gets no cooling controls', async t => {
  const { thermostat, warnings } = await start(t, sample({
    Mode: { Val: 'Heat', Enum: ['Off', 'Heat'] },
    Target: { Sensor: 'Room', Heat: 68, Cool: null, Min: 40, Max: 95, Steps: 1 },
  }));
  assert.equal(thermostat.testCharacteristic(Characteristic.CoolingThresholdTemperature), false);
  assert.deepEqual(thermostat.getCharacteristic(Characteristic.TargetHeatingCoolingState).props.validValues, [0, 1]);
  assert.ok(thermostat.getCharacteristic(Characteristic.TargetTemperature).props.maxValue < 35.2, 'stops at the 95°F heating limit');
  assert.deepEqual(warnings, []);
});

test('the log says when a change was applied', async t => {
  const { handler, set, logs, device } = await start(t);
  await set(Characteristic.TargetTemperature, 21.1);
  device.data.Target.Heat = 70;
  await handler.updateValues();
  assert.ok(logs.some(line => line.includes('applied Heat (70)')));
});

test('the log says when Watts ignores a change, but not before it has had time', async t => {
  const { handler, set, logs } = await start(t);
  await set(Characteristic.TargetTemperature, 21.1);
  await handler.updateValues();
  assert.ok(!logs.some(line => line.includes('did NOT apply')));
  handler.confirmAfterMs = 0;
  await handler.updateValues();
  assert.ok(logs.some(line => line.includes('did NOT apply Heat: sent 70, thermostat still reports 68')));
});
