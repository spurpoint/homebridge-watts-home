import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeDevice, findHandler } from '../dist/devices/index.js';
import { redactDiagnostics } from '../dist/diagnostics.js';

const device = (modelNumber, typeName = 'Thermostat') => ({
  deviceId: 'abc',
  name: 'Master Bathroom',
  deviceModel: { modelNumber, deviceType: { name: typeName } },
});

test('SunStat models use the SunStat thermostat handler', () => {
  for (const model of ['SunstatCorePlus', 'SunStat Command Plus', 'SunstatConnectPlus', 'Sunstat Connect']) {
    assert.equal(findHandler(device(model))?.id, 'sunstat-thermostat', model);
  }
});

test('other Watts products are not claimed yet', () => {
  for (const model of ['tekmar 561', '564B', '670', '171', undefined]) {
    assert.equal(findHandler(device(model)), undefined, String(model));
  }
});

test('describes a device for the log', () => {
  assert.equal(describeDevice(device('tekmar 561')), 'tekmar 561 (Thermostat)');
  assert.equal(describeDevice({ deviceId: 'x', name: 'y' }), 'unknown model');
});

test('diagnostics keep what support needs and remove personal details', () => {
  const raw = {
    deviceId: '3af22f2b-281b-5828-9fea-218f9a1533a0',
    name: 'Master Bathroom',
    requestingUser: 'someone@example.com',
    modelNumber: 'SunstatCorePlus',
    deviceType: 'Thermostat',
    location: { name: 'Home', address: { address: '1 Main St', zipcode: '98101' } },
    isConnected: true,
    data: {
      Sensors: { Floor: { Val: 66, Status: 'Okay' } },
      State: { Op: 'Heat' },
      Mode: { Val: 'Heat', Enum: ['Off', 'Heat'] },
      Target: { Sensor: 'Floor', Heat: 65 },
      DateTime: '2026-12-15T12:00:00Z',
      Units: 'Imperial',
    },
  };
  const redacted = redactDiagnostics(raw);
  const text = JSON.stringify(redacted);

  for (const secret of ['3af22f2b', 'Master Bathroom', 'someone@example.com', '1 Main St', '98101', '2026-12-15']) {
    assert.ok(!text.includes(secret), `${secret} must not appear`);
  }
  assert.equal(redacted.modelNumber, 'SunstatCorePlus');
  assert.equal(redacted.data.Sensors.Floor.Val, 66);
  assert.deepEqual(redacted.data.Mode.Enum, ['Off', 'Heat']);
  assert.equal(redacted.data.Target.Sensor, 'Floor');
  assert.equal(redacted.data.State.Op, 'Heat');
});

test('diagnostics keep the product category but not a device name', () => {
  const redacted = redactDiagnostics({ deviceModel: { modelNumber: 'tekmar 561', deviceType: { name: 'Thermostat' } }, name: 'Garage' });
  assert.equal(redacted.deviceModel.deviceType.name, 'Thermostat');
  assert.equal(redacted.name, '<redacted>');
});
