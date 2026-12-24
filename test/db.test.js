import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';

process.env.TZ = 'Europe/London';

function at(iso) {
  return Math.floor(new Date(iso).getTime() / 1000);
}

test('addReading creates the location once and stores each reading', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 20, at('2026-12-21T12:00:00Z'));
  db.addReading('Dining Room', 21, at('2026-12-21T12:05:00Z'));
  db.addReading('Bedroom', 18, at('2026-12-21T12:05:00Z'));
  const latest = db.latest();
  assert.deepEqual(
    latest.map((row) => row.location),
    ['Dining Room', 'Bedroom'],
  );
  assert.equal(latest[0].celsius, 21);
  assert.equal(latest[0].recorded_at, at('2026-12-21T12:05:00Z'));
  assert.equal(latest[1].celsius, 18);
  db.close();
});

test('addReading matches location names case-insensitively', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 20, at('2026-12-21T12:00:00Z'));
  const reading = db.addReading('dining room', 21, at('2026-12-21T12:05:00Z'));
  assert.equal(reading.location, 'Dining Room');
  assert.equal(db.latest().length, 1);
  db.close();
});

test('latest is empty with no readings', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(db.latest(), []);
  db.close();
});

test('series by minute averages readings in the same minute', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 20, at('2026-12-21T12:00:05Z'));
  db.addReading('Dining Room', 21, at('2026-12-21T12:00:50Z'));
  db.addReading('Dining Room', 22, at('2026-12-21T12:01:10Z'));
  const result = db.series('minute', at('2026-12-21T12:30:00Z'));
  assert.equal(result.bucket, 'minute');
  assert.equal(result.locations.length, 1);
  assert.equal(result.locations[0].name, 'Dining Room');
  assert.deepEqual(result.locations[0].points, [
    { t: '2026-12-21T12:00', at: at('2026-12-21T12:00:27Z'), avg: 20.5, min: 20, max: 21, count: 2 },
    { t: '2026-12-21T12:01', at: at('2026-12-21T12:01:10Z'), avg: 22, min: 22, max: 22, count: 1 },
  ]);
  db.close();
});

test('series by minute leaves out readings older than six hours', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 20, at('2026-12-21T05:59:00Z'));
  db.addReading('Dining Room', 21, at('2026-12-21T06:01:00Z'));
  const result = db.series('minute', at('2026-12-21T12:00:00Z'));
  assert.deepEqual(
    result.locations[0].points.map((point) => point.t),
    ['2026-12-21T06:01'],
  );
  db.close();
});

test('series by hour groups by local hour', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 20, at('2026-06-21T12:10:00Z'));
  db.addReading('Dining Room', 22, at('2026-06-21T12:50:00Z'));
  db.addReading('Dining Room', 19, at('2026-06-21T13:10:00Z'));
  const result = db.series('hour', at('2026-06-21T14:00:00Z'));
  assert.deepEqual(result.locations[0].points, [
    { t: '2026-06-21T13:00', at: at('2026-06-21T12:30:00Z'), avg: 21, min: 20, max: 22, count: 2 },
    { t: '2026-06-21T14:00', at: at('2026-06-21T13:10:00Z'), avg: 19, min: 19, max: 19, count: 1 },
  ]);
  db.close();
});

test('series by day groups by local day', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 20, at('2026-06-20T22:30:00Z'));
  db.addReading('Dining Room', 22, at('2026-06-20T23:30:00Z'));
  db.addReading('Dining Room', 24, at('2026-06-21T10:00:00Z'));
  const result = db.series('day', at('2026-06-22T00:00:00Z'));
  assert.deepEqual(result.locations[0].points, [
    { t: '2026-06-20T00:00', at: at('2026-06-20T22:30:00Z'), avg: 20, min: 20, max: 20, count: 1 },
    { t: '2026-06-21T00:00', at: at('2026-06-21T04:45:00Z'), avg: 23, min: 22, max: 24, count: 2 },
  ]);
  db.close();
});

test('series by week groups Monday to Sunday', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 18, at('2026-12-13T12:00:00Z'));
  db.addReading('Dining Room', 20, at('2026-12-14T12:00:00Z'));
  db.addReading('Dining Room', 22, at('2026-12-20T12:00:00Z'));
  db.addReading('Dining Room', 24, at('2026-12-21T12:00:00Z'));
  const result = db.series('week', at('2026-12-21T13:00:00Z'));
  assert.deepEqual(result.locations[0].points, [
    { t: '2026-12-07T00:00', at: at('2026-12-13T12:00:00Z'), avg: 18, min: 18, max: 18, count: 1 },
    { t: '2026-12-14T00:00', at: at('2026-12-17T12:00:00Z'), avg: 21, min: 20, max: 22, count: 2 },
    { t: '2026-12-21T00:00', at: at('2026-12-21T12:00:00Z'), avg: 24, min: 24, max: 24, count: 1 },
  ]);
  db.close();
});

test('series by month groups by calendar month', () => {
  const db = openDatabase(':memory:');
  db.addReading('Dining Room', 18, at('2026-11-30T12:00:00Z'));
  db.addReading('Dining Room', 20, at('2026-12-01T12:00:00Z'));
  db.addReading('Dining Room', 22, at('2026-12-21T12:00:00Z'));
  const result = db.series('month', at('2026-12-21T13:00:00Z'));
  assert.deepEqual(result.locations[0].points, [
    { t: '2026-11-01T00:00', at: at('2026-11-30T12:00:00Z'), avg: 18, min: 18, max: 18, count: 1 },
    { t: '2026-12-01T00:00', at: at('2026-12-11T12:00:00Z'), avg: 21, min: 20, max: 22, count: 2 },
  ]);
  db.close();
});

test('series keeps locations separate and in creation order', () => {
  const db = openDatabase(':memory:');
  db.addReading('Kitchen', 20, at('2026-12-21T12:00:00Z'));
  db.addReading('Bedroom', 17, at('2026-12-21T12:00:00Z'));
  db.addReading('Kitchen', 21, at('2026-12-21T12:05:00Z'));
  const result = db.series('hour', at('2026-12-21T13:00:00Z'));
  assert.deepEqual(
    result.locations.map((location) => [location.name, location.points.length, location.points[0].avg]),
    [
      ['Kitchen', 1, 20.5],
      ['Bedroom', 1, 17],
    ],
  );
  db.close();
});

test('series rounds averages to two decimals', () => {
  const db = openDatabase(':memory:');
  db.addReading('Kitchen', 20, at('2026-12-21T12:00:00Z'));
  db.addReading('Kitchen', 20, at('2026-12-21T12:01:00Z'));
  db.addReading('Kitchen', 21, at('2026-12-21T12:02:00Z'));
  const result = db.series('hour', at('2026-12-21T13:00:00Z'));
  assert.equal(result.locations[0].points[0].avg, 20.33);
  db.close();
});

test('settings are null until set and can be overwritten', () => {
  const db = openDatabase(':memory:');
  assert.equal(db.getSetting('interval_seconds'), null);
  db.setSetting('interval_seconds', 300);
  assert.equal(db.getSetting('interval_seconds'), '300');
  db.setSetting('interval_seconds', 60);
  assert.equal(db.getSetting('interval_seconds'), '60');
  db.close();
});

test('firstReadingAt and lastReadingAt are empty with no readings', () => {
  const db = openDatabase(':memory:');
  assert.equal(db.firstReadingAt(), null);
  assert.equal(db.lastReadingAt('Outside'), null);
  db.close();
});

test('firstReadingAt covers every location and lastReadingAt only one', () => {
  const db = openDatabase(':memory:');
  db.addReading('Outside', 8, at('2026-12-21T12:15:00Z'));
  db.addReading('Outside', 7, at('2026-12-21T12:00:00Z'));
  db.addReading('Bedroom', 18, at('2026-12-21T11:00:00Z'));
  db.addReading('Bedroom', 18, at('2026-12-21T13:00:00Z'));
  assert.equal(db.firstReadingAt(), at('2026-12-21T11:00:00Z'));
  assert.equal(db.lastReadingAt('Outside'), at('2026-12-21T12:15:00Z'));
  db.close();
});
