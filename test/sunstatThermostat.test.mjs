import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import hap from '@homebridge/hap-nodejs';
import { SunstatThermostatAccessory, safeName } from '../dist/devices/sunstatThermostat.js';
import { round1, sampleDevice } from './helpers.mjs';

const { Service, Characteristic } = hap;
const COMMUNICATION_FAILURE = -70402;

async function build({ showSecondarySensor = false, device = sampleDevice(), legacy = false } = {}) {
  const calls = [];
  const logs = [];
  const log = {
    info: message => logs.push(message),
    warn: message => logs.push(`WARN ${message}`),
    error: message => logs.push(`ERR ${message}`),
  };
  const platform = {
    api: { hap, on: () => undefined },
    log,
    config: { showSecondarySensor },
    Service,
    Characteristic,
    wattsAPI: {
      getDevice: async () => device,
      updateDeviceSettings: async (_id, body) => {
        calls.push(body);
      },
    },
  };
  const accessory = new hap.Accessory('Master Bath', hap.uuid.generate('dev-1'));
  accessory.context = { device: { name: 'Master Bath', deviceId: 'dev-1', deviceModel: { modelNumber: 'SunStat' } }, locationId: 'loc' };
  if (legacy) {
    accessory.addService(Service.TemperatureSensor, 'Room Temperature');
    accessory.addService(Service.Thermostat, 'Floor Temperature', 'floor');
  }
  const wrapper = new SunstatThermostatAccessory(platform, accessory);
  await sleep(50);
  return { accessory, wrapper, platform, calls, logs };
}

const characteristic = (accessory, type) => accessory.getService(Service.Thermostat).getCharacteristic(type);

async function read(accessory, type) {
  const value = await characteristic(accessory, type).handleGetRequest();
  return typeof value === 'number' ? round1(value) : value;
}

test('shows a single Thermostat tile by default', async t => {
  const { accessory, wrapper } = await build();
  t.after(() => wrapper.stop());
  assert.equal(accessory.services.filter(s => s.UUID === Service.Thermostat.UUID).length, 1);
  assert.equal(accessory.services.filter(s => s.UUID === Service.TemperatureSensor.UUID).length, 0);
  assert.equal(accessory.getService(Service.Thermostat).isPrimaryService, true);
});

test('reports temperatures, mode and units from the device', async t => {
  const { accessory, wrapper } = await build();
  t.after(() => wrapper.stop());
  assert.equal(await read(accessory, Characteristic.CurrentTemperature), 18.9);
  assert.equal(await read(accessory, Characteristic.TargetTemperature), 18.3);
  // Mode is Heat even though it is idle right now.
  assert.equal(await read(accessory, Characteristic.TargetHeatingCoolingState), Characteristic.TargetHeatingCoolingState.HEAT);
  assert.equal(await read(accessory, Characteristic.CurrentHeatingCoolingState), Characteristic.CurrentHeatingCoolingState.OFF);
  assert.equal(await read(accessory, Characteristic.TemperatureDisplayUnits), Characteristic.TemperatureDisplayUnits.FAHRENHEIT);

  const target = characteristic(accessory, Characteristic.TargetTemperature);
  assert.deepEqual([target.props.minValue, target.props.maxValue], [4.4, 29.4]);
  assert.deepEqual(characteristic(accessory, Characteristic.TargetHeatingCoolingState).props.validValues, [0, 1]);
});

test('writes whole degrees and the device mode names', async t => {
  const { accessory, wrapper, calls } = await build();
  t.after(() => wrapper.stop());
  await characteristic(accessory, Characteristic.TargetTemperature).handleSetRequest(19);
  await characteristic(accessory, Characteristic.TargetHeatingCoolingState).handleSetRequest(0);
  assert.deepEqual(calls, [{ Settings: { HeatHold: 66 } }, { Settings: { Mode: 'Off' } }]);
});

test('shows the rounded value right after a change', async t => {
  const { accessory, wrapper } = await build();
  t.after(() => wrapper.stop());
  // 28.1 C is 82.58 F; the device takes 83 F, which is 28.3 C.
  await characteristic(accessory, Characteristic.TargetTemperature).handleSetRequest(28.1);
  await sleep(10);
  assert.equal(round1(characteristic(accessory, Characteristic.TargetTemperature).value), 28.3);
});

test('reports a failed write to HomeKit as "No Response"', async t => {
  const { accessory, wrapper, platform } = await build();
  t.after(() => wrapper.stop());
  platform.wattsAPI.updateDeviceSettings = async () => {
    throw new Error('boom');
  };
  await assert.rejects(characteristic(accessory, Characteristic.TargetTemperature).handleSetRequest(20), error => error === COMMUNICATION_FAILURE);
});

test('an offline thermostat shows "No Response"', async t => {
  const { accessory, wrapper } = await build({ device: { ...sampleDevice(), isConnected: false } });
  t.after(() => wrapper.stop());
  await assert.rejects(read(accessory, Characteristic.CurrentTemperature), error => error === COMMUNICATION_FAILURE);
});

test('optional linked sensor shows the other temperature', async t => {
  const { accessory, wrapper } = await build({ showSecondarySensor: true });
  t.after(() => wrapper.stop());
  const sensors = accessory.services.filter(s => s.UUID === Service.TemperatureSensor.UUID);
  assert.equal(sensors.length, 1);
  assert.equal(round1(await sensors[0].getCharacteristic(Characteristic.CurrentTemperature).handleGetRequest()), 17.8);
  assert.ok(accessory.getService(Service.Thermostat).linkedServices.includes(sensors[0]));
});

test('drops the services an older version created', async t => {
  const { accessory, wrapper } = await build({ legacy: true });
  t.after(() => wrapper.stop());
  assert.equal(accessory.getServiceById(Service.Thermostat, 'floor'), undefined);
  assert.equal(accessory.services.filter(s => s.UUID === Service.Thermostat.UUID).length, 1);
  assert.equal(accessory.services.filter(s => s.UUID === Service.TemperatureSensor.UUID).length, 0);
});

test('safeName keeps only characters HomeKit accepts', () => {
  assert.equal(safeName('Master Bath - Floor/Heat!'), 'Master Bath Floor Heat');
  assert.equal(safeName('Cory\'s Café'), 'Cory\'s Café');
  assert.equal(safeName('***'), 'Thermostat');
});
