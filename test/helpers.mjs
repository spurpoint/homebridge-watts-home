export const sampleDevice = () => ({
  deviceId: 'dev-1',
  isConnected: true,
  data: {
    Sensors: { Room: { Val: 64, Status: 'Okay' }, Floor: { Val: 66, Status: 'Okay' } },
    State: { Op: 'Off', Sub: 'Idle' },
    Mode: { Active: 1, Val: 'Heat', Enum: ['Off', 'Heat'] },
    Target: { Active: 1, Sensor: 'Floor', Hold: 0, Heat: 65, Cool: null, Min: 40, Max: 85, Steps: 1 },
    TempUnits: { Val: 'F' },
    Units: 'Imperial',
  },
});

export const round1 = value => Math.round(value * 10) / 10;
