import { describe, expect, it } from 'vitest';
import { FunctionKinds, type FunctionKind } from '../../src/contracts/device';
import type { PlcSignalType } from '../../src/contracts/plc';
import { PlcFieldRoles } from '../../src/plc/fieldRoles';

const rows: readonly (readonly [readonly FunctionKind[], readonly PlcSignalType[] | null])[] = [
  [
    ['proximitySensor', 'pushbuttonNO', 'selectorSwitch', 'positionSwitchNC', 'contactNO'],
    ['digitalInput'],
  ],
  [
    ['temperatureSwitch', 'thermalContactNC', 'thermalContactNO', 'emergencyStop', 'encoder'],
    ['digitalInput'],
  ],
  [['analogSensor', 'temperatureSensor'], ['analogInput']],
  [['coil', 'contactorCoil', 'relayCoil', 'lamp', 'horn', 'buzzer'], ['digitalOutput']],
  [['solenoidValveCoil'], ['digitalOutput', 'analogOutput']],
  [['frequencyConverter'], ['digitalInput', 'digitalOutput', 'analogInput', 'analogOutput']],
  [['terminal', 'terminalPE', 'plugPin', 'socketPin', 'plcDigitalInput', 'plcPowerSupply'], null],
  [['fuse', 'circuitBreaker', 'overloadRelay', 'powerContactNO', 'mainSwitch'], null],
  [['powerSupply', 'resistor', 'diode', 'motor', 'blackBox'], null],
];

describe('PlcFieldRoles', () => {
  it('nennt jede Symbolfunktion genau einmal', () => {
    expect(Object.keys(PlcFieldRoles).sort()).toEqual([...FunctionKinds].sort());
  });

  it.each(rows)('%j', (kinds, expected) => {
    for (const kind of kinds) expect(PlcFieldRoles[kind], kind).toEqual(expected);
  });
});
