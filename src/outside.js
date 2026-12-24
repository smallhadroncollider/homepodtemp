export const OUTSIDE_ROOM = 'Outside';

const API_URL = 'https://api.open-meteo.com/v1/forecast';
const SLOT_SECONDS = 15 * 60;
const DAY_SECONDS = 24 * 60 * 60;
const MAX_PAST_DAYS = 92;
const SETTLE_MS = 5 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;

export function parseCoordinate(value, limit) {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > limit) {
    return null;
  }
  return Math.round(number * 100) / 100;
}

export function createOutsideTracker({
  db,
  latitude,
  longitude,
  fetch = globalThis.fetch,
  now = () => Date.now(),
  log = console.log,
  onReadings = () => {},
}) {
  let timer = null;
  let stopped = false;

  function firstMissingTime(nowSeconds) {
    const last = db.lastReadingAt(OUTSIDE_ROOM);
    if (last !== null) {
      return last + 1;
    }
    return db.firstReadingAt() ?? nowSeconds - SLOT_SECONDS + 1;
  }

  async function update() {
    const nowSeconds = Math.floor(now() / 1000);
    const from = firstMissingTime(nowSeconds);
    const pastDays = Math.floor(nowSeconds / DAY_SECONDS) - Math.floor(from / DAY_SECONDS);
    const query = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      minutely_15: 'temperature_2m',
      past_days: String(Math.min(Math.max(pastDays, 0), MAX_PAST_DAYS)),
      forecast_days: '1',
      timeformat: 'unixtime',
    });
    const response = await fetch(`${API_URL}?${query}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`Open-Meteo answered ${response.status}`);
    }
    const body = await response.json();
    const times = body?.minutely_15?.time;
    const temperatures = body?.minutely_15?.temperature_2m;
    if (!Array.isArray(times) || !Array.isArray(temperatures)) {
      throw new Error('Open-Meteo sent no temperatures');
    }
    if (stopped) {
      return 0;
    }
    let added = 0;
    for (const [index, time] of times.entries()) {
      if (time < from || time > nowSeconds || !Number.isFinite(temperatures[index])) {
        continue;
      }
      db.addReading(OUTSIDE_ROOM, temperatures[index], time);
      added += 1;
    }
    if (added > 0) {
      log(`Outside: added ${added} ${added === 1 ? 'reading' : 'readings'}`);
      onReadings();
    }
    return added;
  }

  function schedule(delayMs) {
    if (stopped) {
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  }

  async function run() {
    try {
      await update();
      const slotMs = SLOT_SECONDS * 1000;
      schedule(slotMs - (now() % slotMs) + SETTLE_MS);
    } catch (error) {
      if (!stopped) {
        log(`Outside temperature unavailable: ${error.message}`);
      }
      schedule(RETRY_MS);
    }
  }

  return {
    update,
    start() {
      stopped = false;
      return run();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
