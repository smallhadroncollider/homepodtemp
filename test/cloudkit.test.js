import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudKitClient } from '../src/cloudkit.js';

function reply(body, { status = 200, token } = {}) {
  const headers = token ? { 'x-apple-cloudkit-web-auth-token': token } : {};
  return new Response(JSON.stringify(body), { status, headers });
}

function setUp(responses, startToken = 'a+b/c=') {
  const requests = [];
  const state = { token: startToken };
  const client = createCloudKitClient({
    container: 'iCloud.test',
    environment: 'development',
    apiToken: 'api',
    getWebAuthToken: () => state.token,
    setWebAuthToken: (token) => {
      state.token = token;
    },
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      const next = responses.shift();
      return typeof next === 'function' ? next() : next;
    },
  });
  return { client, requests, state };
}

test('requests go to the private database with an encoded token', async () => {
  const { client, requests } = setUp([reply({ zones: [] })]);
  await client.listZones();
  assert.equal(
    requests[0].url,
    'https://api.apple-cloudkit.com/database/1/iCloud.test/development/private/zones/list?ckAPIToken=api&ckWebAuthToken=a%2Bb%2Fc%3D',
  );
});

test('overlapping requests run one at a time, each using the renewed token', async () => {
  const { client, requests, state } = setUp(
    [reply({ zones: [] }, { token: 'two' }), reply({ zones: [] }, { token: 'three' })],
    'one',
  );
  await Promise.all([client.listZones(), client.listZones()]);
  assert.match(requests[0].url, /ckWebAuthToken=one$/);
  assert.match(requests[1].url, /ckWebAuthToken=two$/);
  assert.equal(state.token, 'three');
});

test('a renewed token is kept when the request itself fails', async () => {
  const { client, state } = setUp([
    reply({ serverErrorCode: 'THROTTLED', reason: 'slow down', retryAfter: 90 }, { status: 429, token: 'two' }),
  ]);
  await assert.rejects(client.listZones(), (error) => {
    assert.equal(error.code, 'THROTTLED');
    assert.equal(error.retryAfterSeconds, 90);
    assert.equal(error.isAuthError, false);
    return true;
  });
  assert.equal(state.token, 'two');
});

test('a failed request does not block the next one', async () => {
  const { client } = setUp([
    () => {
      throw new TypeError('fetch failed');
    },
    reply({ zones: [] }),
  ]);
  await assert.rejects(client.listZones(), /fetch failed/);
  assert.deepEqual(await client.listZones(), { zones: [] });
});

test('a response that is not JSON is reported by status', async () => {
  const { client } = setUp([new Response('<html>', { status: 502 })]);
  await assert.rejects(client.listZones(), { code: 'HTTP_502' });
});

test('getSignInUrl returns the redirect address without sending a sign-in token', async () => {
  const { client, requests } = setUp([
    reply({ serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://apple.test/sign-in' }, { status: 421 }),
  ]);
  assert.equal(await client.getSignInUrl(), 'https://apple.test/sign-in');
  assert.doesNotMatch(requests[0].url, /ckWebAuthToken/);
});

test('getSignInUrl reports a rejected API token', async () => {
  const { client } = setUp([reply({ serverErrorCode: 'AUTHENTICATION_FAILED' }, { status: 401 })]);
  await assert.rejects(client.getSignInUrl(), { code: 'AUTHENTICATION_FAILED' });
});

test('saveRecords replaces records and separates failures', async () => {
  const { client, requests } = setUp([
    reply({ records: [{ recordName: 'a' }, { recordName: 'b', serverErrorCode: 'TRY_AGAIN_LATER' }] }),
  ]);
  const result = await client.saveRecords('Zone', [{ recordName: 'a' }, { recordName: 'b' }]);
  assert.deepEqual(result.savedNames, ['a']);
  assert.equal(result.errors[0].code, 'TRY_AGAIN_LATER');
  assert.deepEqual(JSON.parse(requests[0].body), {
    zoneID: { zoneName: 'Zone' },
    atomic: false,
    operations: [
      { operationType: 'forceReplace', record: { recordName: 'a' } },
      { operationType: 'forceReplace', record: { recordName: 'b' } },
    ],
  });
});

test('createZone sends the zone name and rejects a failed zone', async () => {
  const { client, requests } = setUp([
    reply({ zones: [{ zoneID: { zoneName: 'Zone' } }] }),
    reply({ zones: [{ serverErrorCode: 'QUOTA_EXCEEDED' }] }),
  ]);
  await client.createZone('Zone');
  assert.deepEqual(JSON.parse(requests[0].body), {
    operations: [{ operationType: 'create', zone: { zoneID: { zoneName: 'Zone' } } }],
  });
  await assert.rejects(client.createZone('Zone'), { code: 'QUOTA_EXCEEDED' });
});
