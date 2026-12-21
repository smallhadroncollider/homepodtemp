import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocation, parseTemperature } from '../src/temperature.js';

test('parseTemperature accepts a number', () => {
  assert.equal(parseTemperature(21.5), 21.5);
});

test('parseTemperature accepts a numeric string', () => {
  assert.equal(parseTemperature('21.5'), 21.5);
});

test('parseTemperature accepts a string with a Celsius unit', () => {
  assert.equal(parseTemperature('21.5°C'), 21.5);
  assert.equal(parseTemperature('21.5 °C'), 21.5);
});

test('parseTemperature accepts a decimal comma', () => {
  assert.equal(parseTemperature('21,5 °C'), 21.5);
});

test('parseTemperature accepts negative values', () => {
  assert.equal(parseTemperature('-3.5°C'), -3.5);
  assert.equal(parseTemperature(-3.5), -3.5);
});

test('parseTemperature converts Fahrenheit strings', () => {
  assert.equal(parseTemperature('68°F'), 20);
  assert.equal(parseTemperature('68 F'), 20);
  assert.equal(parseTemperature('68 degrees Fahrenheit'), 20);
});

test('parseTemperature rounds converted values to two decimals', () => {
  assert.equal(parseTemperature('70°F'), 21.11);
});

test('parseTemperature rejects values that are not temperatures', () => {
  assert.equal(parseTemperature(''), null);
  assert.equal(parseTemperature('warm'), null);
  assert.equal(parseTemperature(null), null);
  assert.equal(parseTemperature(undefined), null);
  assert.equal(parseTemperature({}), null);
  assert.equal(parseTemperature(NaN), null);
  assert.equal(parseTemperature(Infinity), null);
});

test('parseTemperature rejects out of range values', () => {
  assert.equal(parseTemperature(101), null);
  assert.equal(parseTemperature(-51), null);
  assert.equal(parseTemperature('500'), null);
});

test('parseLocation trims and collapses whitespace', () => {
  assert.equal(parseLocation('  Dining   Room '), 'Dining Room');
});

test('parseLocation rejects empty, long and non-string names', () => {
  assert.equal(parseLocation(''), null);
  assert.equal(parseLocation('   '), null);
  assert.equal(parseLocation('x'.repeat(101)), null);
  assert.equal(parseLocation(42), null);
  assert.equal(parseLocation(undefined), null);
});
