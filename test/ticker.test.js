import test from 'node:test';
import assert from 'node:assert/strict';
import { createTicker, parseIntervalSeconds } from '../src/ticker.js';

test('parseIntervalSeconds accepts whole numbers in range', () => {
  assert.equal(parseIntervalSeconds(10), 10);
  assert.equal(parseIntervalSeconds(300), 300);
  assert.equal(parseIntervalSeconds('300'), 300);
  assert.equal(parseIntervalSeconds(86400), 86400);
});

test('parseIntervalSeconds rejects everything else', () => {
  assert.equal(parseIntervalSeconds(9), null);
  assert.equal(parseIntervalSeconds(86401), null);
  assert.equal(parseIntervalSeconds(30.5), null);
  assert.equal(parseIntervalSeconds('abc'), null);
  assert.equal(parseIntervalSeconds(''), null);
  assert.equal(parseIntervalSeconds(null), null);
  assert.equal(parseIntervalSeconds(undefined), null);
});

test('ticker fires at every interval once started', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let ticks = 0;
  const ticker = createTicker({ intervalSeconds: 60, onTick: () => (ticks += 1) });
  t.mock.timers.tick(120 * 1000);
  assert.equal(ticks, 0);
  ticker.start();
  t.mock.timers.tick(59 * 1000);
  assert.equal(ticks, 0);
  t.mock.timers.tick(1000);
  assert.equal(ticks, 1);
  t.mock.timers.tick(120 * 1000);
  assert.equal(ticks, 3);
  ticker.stop();
});

test('ticker stops firing when stopped', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let ticks = 0;
  const ticker = createTicker({ intervalSeconds: 60, onTick: () => (ticks += 1) });
  ticker.start();
  t.mock.timers.tick(60 * 1000);
  ticker.stop();
  t.mock.timers.tick(600 * 1000);
  assert.equal(ticks, 1);
  assert.equal(ticker.status().nextTickAt, null);
});

test('changing the interval reschedules a running ticker', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let ticks = 0;
  const ticker = createTicker({ intervalSeconds: 60, onTick: () => (ticks += 1) });
  ticker.start();
  t.mock.timers.tick(30 * 1000);
  ticker.setIntervalSeconds(10);
  t.mock.timers.tick(10 * 1000);
  assert.equal(ticks, 1);
  t.mock.timers.tick(20 * 1000);
  assert.equal(ticks, 3);
  assert.equal(ticker.status().intervalSeconds, 10);
  ticker.stop();
});

test('changing the interval does not start a stopped ticker', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let ticks = 0;
  const ticker = createTicker({ intervalSeconds: 60, onTick: () => (ticks += 1) });
  ticker.setIntervalSeconds(10);
  t.mock.timers.tick(100 * 1000);
  assert.equal(ticks, 0);
  assert.equal(ticker.status().intervalSeconds, 10);
});

test('status reports the last and next tick times', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1000000 });
  const ticker = createTicker({ intervalSeconds: 60, onTick: () => {} });
  assert.deepEqual(ticker.status(), { intervalSeconds: 60, lastTickAt: null, nextTickAt: null });
  ticker.start();
  assert.deepEqual(ticker.status(), { intervalSeconds: 60, lastTickAt: null, nextTickAt: 1060000 });
  t.mock.timers.tick(60 * 1000);
  assert.deepEqual(ticker.status(), {
    intervalSeconds: 60,
    lastTickAt: 1060000,
    nextTickAt: 1120000,
  });
  ticker.stop();
});
