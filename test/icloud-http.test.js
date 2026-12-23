import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';
import { createHttpServer } from '../src/http.js';

async function startServer(t, icloud) {
  const db = openDatabase(':memory:');
  const server = createHttpServer({ db, ticker: {}, homekit: {}, icloud, log: () => {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    db.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function fakeICloud() {
  const calls = [];
  return {
    calls,
    status: () => ({ state: 'signed_out' }),
    readingAdded: () => calls.push('reading'),
    getSignInUrl: async () => 'https://apple.test/sign-in',
    connect: async (token) => {
      calls.push(token);
      return { state: 'connected' };
    },
    disconnect: async () => {
      calls.push('disconnect');
      return { state: 'signed_out' };
    },
  };
}

test('iCloud is reported off and its actions are missing when not configured', async (t) => {
  const base = await startServer(t, null);
  assert.deepEqual(await (await fetch(`${base}/api/icloud`)).json(), { state: 'off' });
  assert.equal((await fetch(`${base}/api/icloud/sign-in`, { method: 'POST' })).status, 404);
});

test('an accepted reading prompts an upload', async (t) => {
  const icloud = fakeICloud();
  const base = await startServer(t, icloud);
  await fetch(`${base}/api/readings`, {
    method: 'POST',
    body: JSON.stringify({ location: 'Kitchen', temperature: 20 }),
  });
  await fetch(`${base}/api/readings`, { method: 'POST', body: '{}' });
  assert.deepEqual(icloud.calls, ['reading']);
});

test('sign-in returns the address, or 502 when Apple refuses', async (t) => {
  const icloud = fakeICloud();
  const base = await startServer(t, icloud);
  const response = await fetch(`${base}/api/icloud/sign-in`, { method: 'POST' });
  assert.deepEqual(await response.json(), { url: 'https://apple.test/sign-in' });
  icloud.getSignInUrl = async () => {
    throw new Error('refused');
  };
  const failed = await fetch(`${base}/api/icloud/sign-in`, { method: 'POST' });
  assert.equal(failed.status, 502);
  assert.match((await failed.json()).error, /refused/);
});

test('the token is only accepted as JSON text', async (t) => {
  const icloud = fakeICloud();
  const base = await startServer(t, icloud);
  const url = `${base}/api/icloud/token`;
  const json = { 'content-type': 'application/json' };
  assert.equal((await fetch(url, { method: 'PUT', body: '{"token":"x"}' })).status, 415);
  assert.equal((await fetch(url, { method: 'PUT', headers: json, body: '{"token":5}' })).status, 400);
  assert.equal((await fetch(url, { method: 'PUT', headers: json, body: '{"token":""}' })).status, 400);
  assert.deepEqual(icloud.calls, []);
  const response = await fetch(url, { method: 'PUT', headers: json, body: '{"token":"x"}' });
  assert.deepEqual(await response.json(), { state: 'connected' });
  assert.deepEqual(icloud.calls, ['x']);
});

test('DELETE disconnects', async (t) => {
  const icloud = fakeICloud();
  const base = await startServer(t, icloud);
  assert.equal((await fetch(`${base}/api/icloud`, { method: 'DELETE' })).status, 200);
  assert.deepEqual(icloud.calls, ['disconnect']);
});
