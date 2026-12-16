import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseThermostat, toDeviceTemperature } from '../dist/devices/sunstatState.js';
import { sampleDevice } from './helpers.mjs';

test('converts a Fahrenheit device to Celsius for HomeKit', () => {
  const state = parseThermostat(sampleDevice());
  assert.deepEqual(
    [state.currentC, state.otherC, state.targetC, state.minC, state.maxC],
    [18.9, 17.8, 18.3, 4.4, 29.4],
  );
  assert.equal(state.controlSensor, 'floor');
  assert.equal(state.modeOn, true);
  assert.equal(state.heating, false);
});

test('rounds HomeKit setpoints to whole degrees within the device range', () => {
  const state = parseThermostat(sampleDevice());
  assert.equal(toDeviceTemperature(18.5, state), 65);
  assert.equal(toDeviceTemperature(18.3, state), 65);
  assert.equal(toDeviceTemperature(19, state), 66);
  assert.equal(toDeviceTemperature(50, state), 85);
  assert.equal(toDeviceTemperature(-5, state), 40);
});

test('follows the control sensor, and falls back when it has no reading', () => {
  const room = sampleDevice();
  room.data.Target.Sensor = 'Room';
  assert.equal(parseThermostat(room).currentC, 17.8);

  const missing = sampleDevice();
  missing.data.Sensors.Floor.Val = null;
  assert.equal(parseThermostat(missing).controlSensor, 'room');
});

test('handles Celsius accounts without converting twice', () => {
  const device = sampleDevice();
  device.data.TempUnits.Val = 'C';
  device.data.Units = 'Metric';
  device.data.Sensors.Floor.Val = 21.5;
  device.data.Target = { Heat: 22, Min: 5, Max: 30, Steps: 0.5, Sensor: 'Floor' };
  const state = parseThermostat(device);
  assert.equal(state.fahrenheit, false);
  assert.equal(state.currentC, 21.5);
  assert.equal(toDeviceTemperature(22.3, state), 22.5);
});

test('mode, heating and zero readings', () => {
  const off = sampleDevice();
  off.data.Mode.Val = 'Off';
  assert.equal(parseThermostat(off).modeOn, false);

  const heating = sampleDevice();
  heating.data.State.Op = 'Heat';
  assert.equal(parseThermostat(heating).heating, true);

  const zero = sampleDevice();
  zero.data.Sensors.Floor.Val = 0;
  assert.equal(parseThermostat(zero).currentC, -17.8);
});

test('an offline or empty device has no state', () => {
  assert.equal(parseThermostat(undefined), undefined);
  assert.equal(parseThermostat({ ...sampleDevice(), isConnected: false }), undefined);
});
