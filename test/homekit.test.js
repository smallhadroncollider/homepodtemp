import test from 'node:test';
import assert from 'node:assert/strict';
import hap from 'hap-nodejs';
import { createTriggerSwitch, generatePincode, generateUsername } from '../src/homekit.js';

const { Service, Characteristic } = hap;

test('generatePincode has the HomeKit 3-2-3 shape', () => {
  for (let index = 0; index < 50; index += 1) {
    assert.match(generatePincode(), /^\d{3}-\d{2}-\d{3}$/);
  }
});

test('generateUsername is a locally administered unicast MAC address', () => {
  for (let index = 0; index < 50; index += 1) {
    const username = generateUsername();
    assert.match(username, /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/);
    const firstByte = parseInt(username.slice(0, 2), 16);
    assert.equal(firstByte & 0x01, 0);
    assert.equal(firstByte & 0x02, 2);
  }
});

test('the accessory exposes a switch that starts off', () => {
  const trigger = createTriggerSwitch({ name: 'Temperature Trigger', pulseMs: 3000 });
  const service = trigger.accessory.getService(Service.Switch);
  assert.ok(service);
  assert.equal(service.getCharacteristic(Characteristic.On).value, false);
  assert.equal(trigger.isOn(), false);
});

test('pulse switches on and then off after the pulse time', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trigger = createTriggerSwitch({ name: 'Temperature Trigger', pulseMs: 3000 });
  trigger.pulse();
  assert.equal(trigger.isOn(), true);
  t.mock.timers.tick(2999);
  assert.equal(trigger.isOn(), true);
  t.mock.timers.tick(1);
  assert.equal(trigger.isOn(), false);
});

test('pulse notifies subscribers of on and then off', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trigger = createTriggerSwitch({ name: 'Temperature Trigger', pulseMs: 3000 });
  const on = trigger.accessory.getService(Service.Switch).getCharacteristic(Characteristic.On);
  const changes = [];
  on.on('change', (change) => changes.push(change.newValue));
  trigger.pulse();
  t.mock.timers.tick(3000);
  assert.deepEqual(changes, [true, false]);
});

test('a second pulse restarts the off timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trigger = createTriggerSwitch({ name: 'Temperature Trigger', pulseMs: 3000 });
  trigger.pulse();
  t.mock.timers.tick(2000);
  trigger.pulse();
  t.mock.timers.tick(2000);
  assert.equal(trigger.isOn(), true);
  t.mock.timers.tick(1000);
  assert.equal(trigger.isOn(), false);
});

test('switching on from the Home app also switches back off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trigger = createTriggerSwitch({ name: 'Temperature Trigger', pulseMs: 3000 });
  const on = trigger.accessory.getService(Service.Switch).getCharacteristic(Characteristic.On);
  await on.handleSetRequest(true);
  assert.equal(trigger.isOn(), true);
  t.mock.timers.tick(3000);
  assert.equal(trigger.isOn(), false);
});
