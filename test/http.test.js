import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';
import { createHttpServer } from '../src/http.js';

process.env.TZ = 'Europe/London';

const NOW = new Date('2026-12-21T12:30:00Z').getTime();

async function startServer(t) {
  const db = openDatabase(':memory:');
  const intervals = [];
  const logs = [];
  const ticker = {
    intervalSeconds: 300,
    status() {
      return { intervalSeconds: this.intervalSeconds, lastTickAt: null, nextTickAt: NOW + 300000 };
    },
    setIntervalSeconds(seconds) {
      this.intervalSeconds = seconds;
      intervals.push(seconds);
    },
  };
  const server = createHttpServer({
    db,
    ticker,
    homekit: { name: 'Temperature Trigger', pincode: '314-15-926' },
    now: () => NOW,
    log: (line) => logs.push(line),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    db.close();
  });
  return { db, intervals, logs, base: `http://127.0.0.1:${server.address().port}` };
}

function postJson(base, body) {
  return fetch(`${base}/api/readings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('POST /api/readings stores a JSON reading with the server time', async (t) => {
  const { db, base } = await startServer(t);
  const response = await postJson(base, { location: 'Dining Room', temperature: 21.5 });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    location: 'Dining Room',
    celsius: 21.5,
    recorded_at: NOW / 1000,
  });
  assert.equal(db.latest()[0].celsius, 21.5);
});

test('POST /api/readings accepts a temperature string with a unit', async (t) => {
  const { db, base } = await startServer(t);
  const response = await postJson(base, { location: 'Dining Room', temperature: '21,5 °C' });
  assert.equal(response.status, 201);
  assert.equal(db.latest()[0].celsius, 21.5);
});

test('POST /api/readings accepts a form body', async (t) => {
  const { db, base } = await startServer(t);
  const response = await fetch(`${base}/api/readings`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ location: 'Bedroom', temperature: '18.5' }),
  });
  assert.equal(response.status, 201);
  assert.equal(db.latest()[0].location, 'Bedroom');
  assert.equal(db.latest()[0].celsius, 18.5);
});

test('POST /api/readings rejects a missing location', async (t) => {
  const { db, base } = await startServer(t);
  const response = await postJson(base, { temperature: 21.5 });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /location/);
  assert.deepEqual(db.latest(), []);
});

test('POST /api/readings rejects a bad temperature', async (t) => {
  const { db, base } = await startServer(t);
  const response = await postJson(base, { location: 'Dining Room', temperature: 'warm' });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /temperature/);
  assert.deepEqual(db.latest(), []);
});

test('POST /api/readings rejects a body that is not JSON', async (t) => {
  const { base } = await startServer(t);
  const response = await fetch(`${base}/api/readings`, { method: 'POST', body: 'nope' });
  assert.equal(response.status, 400);
});

test('POST /api/readings rejects an oversized body', async (t) => {
  const { base } = await startServer(t);
  const response = await postJson(base, { location: 'x'.repeat(20000), temperature: 20 });
  assert.equal(response.status, 413);
});

test('GET /api/readings returns bucketed series with a gap size', async (t) => {
  const { db, base } = await startServer(t);
  db.addReading('Dining Room', 20, NOW / 1000 - 600);
  db.addReading('Dining Room', 22, NOW / 1000 - 590);
  const response = await fetch(`${base}/api/readings?bucket=minute`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.bucket, 'minute');
  assert.equal(body.gapSeconds, 750);
  assert.equal(body.locations.length, 1);
  assert.equal(body.locations[0].name, 'Dining Room');
  assert.deepEqual(body.locations[0].points, [
    { t: '2026-12-21T12:20', at: NOW / 1000 - 595, avg: 21, min: 20, max: 22, count: 2 },
  ]);
});

test('GET /api/readings uses the bucket size for the gap when it is larger than the interval', async (t) => {
  const { base } = await startServer(t);
  const response = await fetch(`${base}/api/readings?bucket=day`);
  assert.equal((await response.json()).gapSeconds, 216000);
});

test('GET /api/readings defaults to hourly', async (t) => {
  const { base } = await startServer(t);
  const response = await fetch(`${base}/api/readings`);
  assert.equal((await response.json()).bucket, 'hour');
});

test('GET /api/readings rejects an unknown bucket', async (t) => {
  const { base } = await startServer(t);
  const response = await fetch(`${base}/api/readings?bucket=decade`);
  assert.equal(response.status, 400);
  const inherited = await fetch(`${base}/api/readings?bucket=toString`);
  assert.equal(inherited.status, 400);
});

test('GET /api/latest returns the newest reading per location', async (t) => {
  const { db, base } = await startServer(t);
  db.addReading('Dining Room', 20, NOW / 1000 - 600);
  db.addReading('Dining Room', 22, NOW / 1000 - 300);
  db.addReading('Bedroom', 18, NOW / 1000 - 300);
  const body = await (await fetch(`${base}/api/latest`)).json();
  assert.deepEqual(
    body.locations.map((row) => [row.location, row.celsius]),
    [
      ['Dining Room', 22],
      ['Bedroom', 18],
    ],
  );
});

test('GET /api/status returns the interval and HomeKit pairing details', async (t) => {
  const { base } = await startServer(t);
  const body = await (await fetch(`${base}/api/status`)).json();
  assert.deepEqual(body, {
    intervalSeconds: 300,
    lastTickAt: null,
    nextTickAt: NOW + 300000,
    minIntervalSeconds: 10,
    maxIntervalSeconds: 86400,
    homekit: { name: 'Temperature Trigger', pincode: '314-15-926' },
  });
});

test('PUT /api/settings saves the interval and reschedules the ticker', async (t) => {
  const { db, intervals, base } = await startServer(t);
  const response = await fetch(`${base}/api/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ intervalSeconds: 60 }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).intervalSeconds, 60);
  assert.deepEqual(intervals, [60]);
  assert.equal(db.getSetting('interval_seconds'), '60');
});

test('PUT /api/settings rejects an interval out of range', async (t) => {
  const { db, intervals, base } = await startServer(t);
  const response = await fetch(`${base}/api/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ intervalSeconds: 1 }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(intervals, []);
  assert.equal(db.getSetting('interval_seconds'), null);
});

test('GET / and its assets are served', async (t) => {
  const { base } = await startServer(t);
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /HomePod temperatures/);
  for (const path of ['/style.css', '/app.js', '/chart.js']) {
    const asset = await fetch(`${base}${path}`);
    assert.equal(asset.status, 200, path);
  }
});

test('GET /health reports ok', async (t) => {
  const { base } = await startServer(t);
  const response = await fetch(`${base}/health`);
  assert.deepEqual(await response.json(), { ok: true });
});

test('unknown paths return 404', async (t) => {
  const { base } = await startServer(t);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
  assert.equal((await fetch(`${base}/api/readings`, { method: 'DELETE' })).status, 404);
});

test('POST /api/readings logs an accepted reading', async (t) => {
  const { logs, base } = await startServer(t);
  await postJson(base, { location: 'Dining Room', temperature: 21.5 });
  assert.deepEqual(logs, ['Reading from 127.0.0.1: Dining Room 21.5 °C']);
});

test('POST /api/readings logs a rejected location with the body', async (t) => {
  const { logs, base } = await startServer(t);
  await postJson(base, { location: '', temperature: 21.5 });
  assert.deepEqual(logs, [
    'Rejected reading from 127.0.0.1: bad location: {"location":"","temperature":21.5}',
  ]);
});

test('POST /api/readings logs a rejected temperature with the body', async (t) => {
  const { logs, base } = await startServer(t);
  await postJson(base, { location: 'Kitchen', temperature: '' });
  assert.deepEqual(logs, [
    'Rejected reading from 127.0.0.1: bad temperature: {"location":"Kitchen","temperature":""}',
  ]);
});

test('POST /api/readings logs a body that is not JSON', async (t) => {
  const { logs, base } = await startServer(t);
  await fetch(`${base}/api/readings`, { method: 'POST', body: 'nope' });
  assert.deepEqual(logs, ['Rejected reading from 127.0.0.1: not JSON or a form: nope']);
});

test('POST /api/readings logs an oversized body', async (t) => {
  const { logs, base } = await startServer(t);
  await postJson(base, { location: 'x'.repeat(20000), temperature: 20 });
  assert.deepEqual(logs, ['Rejected reading from 127.0.0.1: body too large']);
});

test('reading the API does not log', async (t) => {
  const { logs, base } = await startServer(t);
  await fetch(`${base}/api/latest`);
  await fetch(`${base}/api/readings`);
  assert.deepEqual(logs, []);
});
