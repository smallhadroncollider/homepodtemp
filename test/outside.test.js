import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';
import { createOutsideTracker, parseCoordinate } from '../src/outside.js';

const NOW = Date.parse('2026-12-23T10:20:00Z');

function at(iso) {
  return Date.parse(iso) / 1000;
}

function weather(entries) {
  return Response.json({
    minutely_15: {
      time: entries.map(([iso]) => at(iso)),
      temperature_2m: entries.map(([, celsius]) => celsius),
    },
  });
}

function setUp(t, { fetch, now = () => NOW, onReadings }) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const logs = [];
  const tracker = createOutsideTracker({
    db,
    latitude: 51.5,
    longitude: -0.12,
    fetch,
    now,
    log: (line) => logs.push(line),
    onReadings,
  });
  return { db, tracker, logs };
}

function outsideReadings(db, day) {
  const id = db.latest().find((row) => row.location === 'Outside').location_id;
  return db.dayReadings(id, day).map((row) => [row.recorded_at, row.celsius]);
}

test('parseCoordinate rounds to two decimal places', () => {
  assert.equal(parseCoordinate('51.50735', 90), 51.51);
  assert.equal(parseCoordinate('-0.12776', 180), -0.13);
  assert.equal(parseCoordinate('0', 90), 0);
});

test('parseCoordinate rejects missing, malformed and out of range values', () => {
  assert.equal(parseCoordinate(undefined, 90), null);
  assert.equal(parseCoordinate('', 90), null);
  assert.equal(parseCoordinate(' ', 90), null);
  assert.equal(parseCoordinate('north', 90), null);
  assert.equal(parseCoordinate('90.1', 90), null);
});

test('the first update fills in readings back to the oldest one and ignores the future', async (t) => {
  const urls = [];
  let notified = 0;
  const { db, tracker } = setUp(t, {
    fetch: async (url) => {
      urls.push(new URL(url));
      return weather([
        ['2026-12-21T17:15:00Z', 5],
        ['2026-12-21T17:30:00Z', 6],
        ['2026-12-23T10:15:00Z', 9.3],
        ['2026-12-23T10:30:00Z', 10],
      ]);
    },
    onReadings: () => (notified += 1),
  });
  db.addReading('Bedroom', 18, at('2026-12-21T17:24:00Z'));
  assert.equal(await tracker.update(), 2);
  assert.deepEqual(outsideReadings(db, '2026-12-21'), [[at('2026-12-21T17:30:00Z'), 6]]);
  assert.deepEqual(outsideReadings(db, '2026-12-23'), [[at('2026-12-23T10:15:00Z'), 9.3]]);
  assert.equal(notified, 1);
  assert.equal(urls[0].searchParams.get('latitude'), '51.5');
  assert.equal(urls[0].searchParams.get('longitude'), '-0.12');
  assert.equal(urls[0].searchParams.get('past_days'), '2');
  assert.ok(db.pendingDays(10).some((row) => row.location === 'Outside' && row.day === '2026-12-21'));
});

test('later updates only add what is missing', async (t) => {
  let entries = [['2026-12-23T10:15:00Z', 9]];
  let notified = 0;
  const { db, tracker } = setUp(t, {
    fetch: async () => weather(entries),
    onReadings: () => (notified += 1),
  });
  db.addReading('Outside', 8, at('2026-12-23T10:00:00Z'));
  assert.equal(await tracker.update(), 1);
  entries = [['2026-12-23T10:00:00Z', 1], ['2026-12-23T10:15:00Z', 2]];
  assert.equal(await tracker.update(), 0);
  assert.equal(notified, 1);
  assert.deepEqual(outsideReadings(db, '2026-12-23'), [
    [at('2026-12-23T10:00:00Z'), 8],
    [at('2026-12-23T10:15:00Z'), 9],
  ]);
});

test('an empty database only gets the current reading', async (t) => {
  const { db, tracker } = setUp(t, {
    fetch: async () => weather([['2026-12-23T10:00:00Z', 8], ['2026-12-23T10:15:00Z', 9]]),
  });
  assert.equal(await tracker.update(), 1);
  assert.deepEqual(outsideReadings(db, '2026-12-23'), [[at('2026-12-23T10:15:00Z'), 9]]);
});

test('missing temperatures are skipped', async (t) => {
  const { db, tracker } = setUp(t, {
    fetch: async () => weather([['2026-12-23T10:15:00Z', null]]),
  });
  assert.equal(await tracker.update(), 0);
  assert.deepEqual(db.latest(), []);
});

test('it never asks for more than 92 days', async (t) => {
  let url;
  const { db, tracker } = setUp(t, {
    fetch: async (requested) => {
      url = new URL(requested);
      return weather([]);
    },
  });
  db.addReading('Bedroom', 18, at('2025-01-01T00:00:00Z'));
  await tracker.update();
  assert.equal(url.searchParams.get('past_days'), '92');
});

test('it updates just after every quarter of an hour', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0;
  const { tracker } = setUp(t, {
    fetch: async () => {
      requests += 1;
      return weather([]);
    },
  });
  await tracker.start();
  assert.equal(requests, 1);
  t.mock.timers.tick(10 * 60 * 1000 + 4999);
  assert.equal(requests, 1);
  t.mock.timers.tick(1);
  assert.equal(requests, 2);
  tracker.stop();
});

test('a failed update is logged and tried again after five minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0;
  const { tracker, logs } = setUp(t, {
    fetch: async () => {
      requests += 1;
      return new Response('', { status: 503 });
    },
  });
  await tracker.start();
  assert.deepEqual(logs, ['Outside temperature unavailable: Open-Meteo answered 503']);
  t.mock.timers.tick(5 * 60 * 1000);
  assert.equal(requests, 2);
  tracker.stop();
});

test('an answer without temperatures is an error', async (t) => {
  const { tracker } = setUp(t, { fetch: async () => Response.json({}) });
  await assert.rejects(tracker.update(), /no temperatures/);
});

test('nothing is saved or scheduled after stopping', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answer;
  let requests = 0;
  const { db, tracker } = setUp(t, {
    fetch: () => {
      requests += 1;
      return new Promise((resolve) => (answer = resolve));
    },
  });
  const started = tracker.start();
  tracker.stop();
  answer(weather([['2026-12-23T10:15:00Z', 9]]));
  await started;
  t.mock.timers.tick(60 * 60 * 1000);
  assert.equal(requests, 1);
  assert.deepEqual(db.latest(), []);
});
