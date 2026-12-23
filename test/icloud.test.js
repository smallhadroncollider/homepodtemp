import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';
import { buildRecord, createICloudSync, recordNameFor } from '../src/icloud.js';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const HOUR = 60 * 60 * 1000;

function at(iso) {
  return Date.parse(iso) / 1000;
}

function setUp(t, { onSave = null } = {}) {
  const db = openDatabase(':memory:');
  const cloud = { records: new Map(), zoneExists: true, failure: null, requests: [], count: 0 };
  const clock = { now: NOW };
  const logs = [];
  const options = {
    db,
    container: 'iCloud.test',
    environment: 'development',
    apiToken: 'api',
    now: () => clock.now,
    log: (line) => logs.push(line),
    fetch: async (url, { body }) => {
      const path = new URL(url).pathname.split('/private/')[1];
      cloud.requests.push(path);
      cloud.count += 1;
      const headers = { 'x-apple-cloudkit-web-auth-token': `token-${cloud.count}` };
      if (cloud.failure !== null) {
        return new Response(JSON.stringify(cloud.failure.body), { status: cloud.failure.status });
      }
      if (path === 'zones/modify') {
        cloud.zoneExists = true;
        return new Response(JSON.stringify({ zones: [{}] }), { headers });
      }
      if (path === 'records/modify') {
        if (!cloud.zoneExists) {
          return new Response(JSON.stringify({ serverErrorCode: 'ZONE_NOT_FOUND' }), { status: 404, headers });
        }
        if (onSave !== null) {
          onSave(db);
        }
        const records = JSON.parse(body).operations.map((operation) => operation.record);
        for (const record of records) {
          cloud.records.set(record.recordName, record);
        }
        return new Response(JSON.stringify({ records }), { headers });
      }
      return new Response(JSON.stringify({ zones: [] }), { headers });
    },
  };
  const icloud = createICloudSync(options);
  t.after(async () => {
    await icloud.stop();
    db.close();
  });
  return { db, cloud, clock, logs, icloud, options };
}

test('buildRecord stores readings as seconds since midnight UTC', () => {
  const record = buildRecord({
    room: 'Dining Room',
    day: '2026-12-23',
    readings: [{ recorded_at: at('2026-12-23T07:05:00Z'), celsius: 19.8 }],
  });
  assert.equal(record.recordType, 'RoomDay');
  assert.match(record.recordName, /^[0-9a-f]{16}-2026-12-23$/);
  assert.deepEqual(record.fields, {
    room: { value: 'Dining Room' },
    day: { value: '2026-12-23' },
    readings: { value: '[[25500,19.8]]' },
  });
});

test('connecting uploads existing history, one record per room per UTC day', async (t) => {
  const { db, cloud, icloud } = setUp(t);
  db.addReading('Kitchen', 19, at('2026-12-22T23:59:59Z'));
  db.addReading('Kitchen', 20, at('2026-12-23T00:00:00Z'));
  db.addReading('Bedroom', 18, at('2026-12-23T00:05:00Z'));
  for (const entry of db.pendingDays(10)) {
    db.clearPendingDay(entry.location_id, entry.day, entry.revision);
  }
  await icloud.connect('first');
  await icloud.sync();
  assert.equal(cloud.records.size, 3);
  assert.equal(cloud.records.get(recordNameFor('Kitchen', '2026-12-22')).fields.readings.value, '[[86399,19]]');
  assert.equal(cloud.records.get(recordNameFor('Kitchen', '2026-12-23')).fields.readings.value, '[[0,20]]');
  assert.equal(icloud.status().pendingDays, 0);
  assert.equal(icloud.status().syncedAt, NOW);
});

test('more days than fit in one request are all uploaded', async (t) => {
  const { db, cloud, icloud } = setUp(t);
  for (let day = 0; day < 45; day += 1) {
    db.addReading('Kitchen', 20, NOW / 1000 - day * 86400);
  }
  await icloud.connect('first');
  await icloud.sync();
  assert.equal(cloud.records.size, 45);
  assert.equal(cloud.requests.filter((path) => path === 'records/modify').length, 3);
});

test('a missing zone is created and the upload repeated', async (t) => {
  const { db, cloud, icloud } = setUp(t);
  cloud.zoneExists = false;
  db.addReading('Kitchen', 20, NOW / 1000);
  await icloud.connect('first');
  await icloud.sync();
  assert.deepEqual(cloud.requests, ['zones/list', 'records/modify', 'zones/modify', 'records/modify']);
  assert.equal(cloud.records.size, 1);
});

test('a reading that arrives during an upload is uploaded too', async (t) => {
  let added = false;
  const { cloud, db, icloud } = setUp(t, {
    onSave(database) {
      if (!added) {
        added = true;
        database.addReading('Kitchen', 21, NOW / 1000 + 5);
      }
    },
  });
  db.addReading('Kitchen', 20, NOW / 1000);
  await icloud.connect('first');
  await icloud.sync();
  assert.equal(
    cloud.records.get(recordNameFor('Kitchen', '2026-12-23')).fields.readings.value,
    '[[43200,20],[43205,21]]',
  );
  assert.equal(icloud.status().pendingDays, 0);
});

test('an outage keeps the days pending and the sign-in', async (t) => {
  const { db, cloud, icloud } = setUp(t);
  await icloud.connect('first');
  db.addReading('Kitchen', 20, NOW / 1000);
  cloud.failure = { status: 503, body: { serverErrorCode: 'TRY_AGAIN_LATER' } };
  await icloud.sync();
  assert.equal(icloud.status().state, 'connected');
  assert.equal(icloud.status().pendingDays, 1);
  assert.match(icloud.status().error, /TRY_AGAIN_LATER/);
  cloud.failure = null;
  await icloud.sync();
  assert.equal(icloud.status().pendingDays, 0);
  assert.equal(icloud.status().error, null);
});

test('a rejected token signs out, reports how long it lasted and keeps readings', async (t) => {
  const { db, cloud, clock, logs, icloud } = setUp(t);
  await icloud.connect('first');
  db.addReading('Kitchen', 20, NOW / 1000);
  clock.now += 36 * HOUR;
  cloud.failure = { status: 401, body: { serverErrorCode: 'AUTHENTICATION_FAILED' } };
  await icloud.sync();
  assert.equal(icloud.status().state, 'signed_out');
  assert.equal(icloud.status().pendingDays, 1);
  assert.match(icloud.status().error, /ended after 36\.0 hours/);
  assert.match(logs[0], /ended after 36\.0 hours/);
});

test('connecting with a rejected token reports signed out', async (t) => {
  const { cloud, icloud } = setUp(t);
  cloud.failure = { status: 401, body: { serverErrorCode: 'AUTHENTICATION_FAILED' } };
  const status = await icloud.connect('bad');
  assert.equal(status.state, 'signed_out');
  assert.match(status.error, /Sign in again/);
});

test('keepAlive renews only when the token has been idle', async (t) => {
  const { cloud, clock, icloud } = setUp(t);
  await icloud.keepAlive();
  assert.equal(cloud.count, 0);
  await icloud.connect('first');
  assert.equal(cloud.count, 1);
  await icloud.keepAlive();
  assert.equal(cloud.count, 1);
  clock.now += HOUR;
  await icloud.keepAlive();
  assert.equal(cloud.count, 2);
  assert.equal(icloud.status().renewedAt, clock.now);
});

test('the sign-in survives a restart but not a change of container', async (t) => {
  const { icloud, options } = setUp(t);
  await icloud.connect('first');
  assert.equal(createICloudSync(options).status().state, 'connected');
  const moved = createICloudSync({ ...options, environment: 'production' });
  assert.equal(moved.status().state, 'signed_out');
});

test('disconnect forgets the token and status never includes it', async (t) => {
  const { db, icloud } = setUp(t);
  const status = await icloud.connect('first');
  assert.doesNotMatch(JSON.stringify(status), /token-|first/);
  assert.equal((await icloud.disconnect()).state, 'signed_out');
  assert.equal(db.getSetting('icloud_web_auth_token'), null);
});

test('nothing is sent while signed out', async (t) => {
  const { db, cloud, icloud } = setUp(t);
  db.addReading('Kitchen', 20, NOW / 1000);
  icloud.readingAdded();
  await icloud.sync();
  assert.equal(cloud.count, 0);
  assert.equal(icloud.status().pendingDays, 1);
});
