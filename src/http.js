import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BUCKETS } from './db.js';
import { parseLocation, parseTemperature } from './temperature.js';
import { parseIntervalSeconds, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS } from './ticker.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

const STATIC_FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/chart.js': { file: 'chart.js', type: 'text/javascript; charset=utf-8' },
};

const MAX_BODY_BYTES = 10 * 1024;

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(payload);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseFields(request, body) {
  const contentType = request.headers['content-type'] ?? '';
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(body));
  }
  try {
    const parsed = JSON.parse(body);
    return parsed !== null && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function createHttpServer({ db, ticker, homekit, icloud = null, now = () => Date.now(), log = console.log }) {
  async function handle(request, response) {
    const url = new URL(request.url, 'http://localhost');

    if (request.method === 'GET' && STATIC_FILES[url.pathname]) {
      const entry = STATIC_FILES[url.pathname];
      const content = await readFile(PUBLIC_DIR + entry.file);
      response.writeHead(200, { 'content-type': entry.type, 'cache-control': 'no-cache' });
      response.end(content);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/readings') {
      const sender = request.socket.remoteAddress;
      const body = await readBody(request);
      if (body === null) {
        log(`Rejected reading from ${sender}: body too large`);
        sendJson(response, 413, { error: 'Body too large' });
        return;
      }
      const fields = parseFields(request, body);
      if (fields === null) {
        log(`Rejected reading from ${sender}: not JSON or a form: ${body.slice(0, 300)}`);
        sendJson(response, 400, { error: 'Body must be JSON or a form' });
        return;
      }
      const location = parseLocation(fields.location);
      if (location === null) {
        log(`Rejected reading from ${sender}: bad location: ${body.slice(0, 300)}`);
        sendJson(response, 400, { error: 'location must be a name of 1 to 100 characters' });
        return;
      }
      const celsius = parseTemperature(fields.temperature);
      if (celsius === null) {
        log(`Rejected reading from ${sender}: bad temperature: ${body.slice(0, 300)}`);
        sendJson(response, 400, { error: 'temperature must be a number between -50 and 100 °C' });
        return;
      }
      const reading = db.addReading(location, celsius, Math.floor(now() / 1000));
      log(`Reading from ${sender}: ${reading.location} ${celsius} °C`);
      if (icloud !== null) {
        icloud.readingAdded();
      }
      sendJson(response, 201, reading);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/readings') {
      const bucket = url.searchParams.get('bucket') ?? 'hour';
      if (!Object.hasOwn(BUCKETS, bucket)) {
        sendJson(response, 400, { error: 'bucket must be minute, hour, day, week or month' });
        return;
      }
      const series = db.series(bucket, Math.floor(now() / 1000));
      const intervalSeconds = ticker.status().intervalSeconds;
      const gapSeconds = Math.round(Math.max(BUCKETS[bucket].seconds, intervalSeconds) * 2.5);
      sendJson(response, 200, { ...series, gapSeconds });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/latest') {
      sendJson(response, 200, { locations: db.latest() });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/status') {
      sendJson(response, 200, {
        ...ticker.status(),
        minIntervalSeconds: MIN_INTERVAL_SECONDS,
        maxIntervalSeconds: MAX_INTERVAL_SECONDS,
        homekit,
      });
      return;
    }

    if (request.method === 'PUT' && url.pathname === '/api/settings') {
      const body = await readBody(request);
      if (body === null) {
        sendJson(response, 413, { error: 'Body too large' });
        return;
      }
      const fields = parseFields(request, body);
      const intervalSeconds = fields === null ? null : parseIntervalSeconds(fields.intervalSeconds);
      if (intervalSeconds === null) {
        sendJson(response, 400, {
          error: `intervalSeconds must be a whole number from ${MIN_INTERVAL_SECONDS} to ${MAX_INTERVAL_SECONDS}`,
        });
        return;
      }
      db.setSetting('interval_seconds', intervalSeconds);
      ticker.setIntervalSeconds(intervalSeconds);
      sendJson(response, 200, ticker.status());
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/icloud') {
      sendJson(response, 200, icloud === null ? { state: 'off' } : icloud.status());
      return;
    }

    if (icloud !== null && request.method === 'POST' && url.pathname === '/api/icloud/sign-in') {
      try {
        sendJson(response, 200, { url: await icloud.getSignInUrl() });
      } catch (error) {
        log(`iCloud sign-in page unavailable: ${error.message}`);
        sendJson(response, 502, { error: `iCloud sign-in page unavailable: ${error.message}` });
      }
      return;
    }

    if (icloud !== null && request.method === 'PUT' && url.pathname === '/api/icloud/token') {
      if (!/^application\/json\s*(;|$)/i.test(request.headers['content-type'] ?? '')) {
        sendJson(response, 415, { error: 'Content-Type must be application/json' });
        return;
      }
      const body = await readBody(request);
      if (body === null) {
        sendJson(response, 413, { error: 'Body too large' });
        return;
      }
      const fields = parseFields(request, body);
      if (fields === null || typeof fields.token !== 'string' || fields.token === '') {
        sendJson(response, 400, { error: 'token must be text' });
        return;
      }
      sendJson(response, 200, await icloud.connect(fields.token));
      return;
    }

    if (icloud !== null && request.method === 'DELETE' && url.pathname === '/api/icloud') {
      sendJson(response, 200, await icloud.disconnect());
      return;
    }

    sendJson(response, 404, { error: 'Not found' });
  }

  return createServer((request, response) => {
    handle(request, response).catch((error) => {
      console.error(error);
      if (!response.headersSent) {
        sendJson(response, 500, { error: 'Internal error' });
      } else {
        response.end();
      }
    });
  });
}
