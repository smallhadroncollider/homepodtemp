import { createHash } from 'node:crypto';
import { createCloudKitClient } from './cloudkit.js';

export const ZONE_NAME = 'Temperatures';
export const RECORD_TYPE = 'RoomDay';

const BATCH_SIZE = 20;
const SYNC_DELAY_MS = 5 * 1000;
const FIRST_RETRY_MS = 60 * 1000;
const MAX_RETRY_MS = 30 * 60 * 1000;
const KEEP_ALIVE_MS = 10 * 60 * 1000;

export function recordNameFor(room, day) {
  return `${createHash('sha256').update(room).digest('hex').slice(0, 16)}-${day}`;
}

export function buildRecord({ room, day, readings }) {
  const midnight = Date.parse(`${day}T00:00:00Z`) / 1000;
  return {
    recordType: RECORD_TYPE,
    recordName: recordNameFor(room, day),
    fields: {
      room: { value: room },
      day: { value: day },
      readings: {
        value: JSON.stringify(readings.map((reading) => [reading.recorded_at - midnight, reading.celsius])),
      },
    },
  };
}

export function createICloudSync({
  db,
  container,
  environment,
  apiToken,
  fetch = globalThis.fetch,
  now = () => Date.now(),
  log = console.log,
}) {
  const target = `${container}/${environment}`;
  if (db.getSetting('icloud_target') !== target) {
    db.deleteSetting('icloud_web_auth_token');
    db.deleteSetting('icloud_signed_in_at');
    db.deleteSetting('icloud_renewed_at');
    db.deleteSetting('icloud_synced_at');
    db.setSetting('icloud_target', target);
  }

  let syncTimer = null;
  let keepAliveTimer = null;
  let running = null;
  let retryMs = FIRST_RETRY_MS;
  let lastError = null;
  let stopped = false;

  const client = createCloudKitClient({
    container,
    environment,
    apiToken,
    fetch,
    getWebAuthToken: () => db.getSetting('icloud_web_auth_token'),
    setWebAuthToken(token) {
      db.setSetting('icloud_web_auth_token', token);
      db.setSetting('icloud_renewed_at', now());
    },
  });

  function isConnected() {
    return db.getSetting('icloud_web_auth_token') !== null;
  }

  function schedule(delayMs) {
    if (stopped) {
      return;
    }
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      sync();
    }, delayMs);
  }

  function handleAuthError(error) {
    const signedInAt = Number(db.getSetting('icloud_signed_in_at') ?? now());
    const hours = ((now() - signedInAt) / (60 * 60 * 1000)).toFixed(1);
    db.deleteSetting('icloud_web_auth_token');
    lastError = `iCloud sign-in ended after ${hours} hours (${error.code}). Sign in again.`;
    log(lastError);
  }

  async function saveWithZone(records) {
    const result = await client.saveRecords(ZONE_NAME, records).catch((error) => {
      if (error.code === 'ZONE_NOT_FOUND') {
        return { savedNames: [], errors: [error] };
      }
      throw error;
    });
    if (!result.errors.some((error) => error.code === 'ZONE_NOT_FOUND')) {
      return result;
    }
    await client.createZone(ZONE_NAME);
    return client.saveRecords(ZONE_NAME, records);
  }

  async function uploadPending() {
    while (!stopped && isConnected()) {
      const pending = db.pendingDays(BATCH_SIZE);
      if (pending.length === 0) {
        return;
      }
      const records = pending.map((entry) =>
        buildRecord({
          room: entry.location,
          day: entry.day,
          readings: db.dayReadings(entry.location_id, entry.day),
        }),
      );
      const { savedNames, errors } = await saveWithZone(records);
      if (stopped) {
        return;
      }
      for (const entry of pending) {
        if (savedNames.includes(recordNameFor(entry.location, entry.day))) {
          db.clearPendingDay(entry.location_id, entry.day, entry.revision);
        }
      }
      if (errors.length > 0) {
        throw errors.find((error) => error.isAuthError) ?? errors[0];
      }
      if (savedNames.length === 0) {
        throw new Error('iCloud did not confirm any saved records');
      }
      db.setSetting('icloud_synced_at', now());
    }
  }

  async function runSync() {
    try {
      await uploadPending();
      if (stopped) {
        return;
      }
      if (isConnected()) {
        lastError = null;
      }
      retryMs = FIRST_RETRY_MS;
    } catch (error) {
      if (stopped) {
        return;
      }
      if (error.isAuthError) {
        handleAuthError(error);
        return;
      }
      lastError = `Upload failed: ${error.message}`;
      log(`iCloud ${lastError}`);
      schedule(Math.max(retryMs, (error.retryAfterSeconds ?? 0) * 1000));
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
  }

  function sync() {
    if (running === null) {
      running = runSync().finally(() => {
        running = null;
      });
    }
    return running;
  }

  async function keepAlive() {
    if (!isConnected()) {
      return;
    }
    const renewedAt = Number(db.getSetting('icloud_renewed_at') ?? 0);
    if (now() - renewedAt < KEEP_ALIVE_MS) {
      return;
    }
    try {
      await client.listZones();
    } catch (error) {
      if (stopped) {
        return;
      }
      if (error.isAuthError) {
        handleAuthError(error);
        return;
      }
      log(`iCloud renewal failed: ${error.message}`);
    }
  }

  function status() {
    const signedInAt = db.getSetting('icloud_signed_in_at');
    const renewedAt = db.getSetting('icloud_renewed_at');
    const syncedAt = db.getSetting('icloud_synced_at');
    return {
      state: isConnected() ? 'connected' : 'signed_out',
      signedInAt: signedInAt === null ? null : Number(signedInAt),
      renewedAt: renewedAt === null ? null : Number(renewedAt),
      syncedAt: syncedAt === null ? null : Number(syncedAt),
      pendingDays: db.pendingDayCount(),
      error: lastError,
    };
  }

  return {
    start() {
      keepAliveTimer = setInterval(keepAlive, KEEP_ALIVE_MS / 2);
      if (isConnected()) {
        schedule(SYNC_DELAY_MS);
      }
    },

    async stop() {
      stopped = true;
      clearTimeout(syncTimer);
      clearInterval(keepAliveTimer);
      await running;
      await client.betweenRequests(() => {});
    },

    readingAdded() {
      if (isConnected() && syncTimer === null) {
        schedule(SYNC_DELAY_MS);
      }
    },

    getSignInUrl() {
      return client.getSignInUrl();
    },

    async connect(token) {
      await client.betweenRequests(() => {
        db.setSetting('icloud_web_auth_token', token);
        db.setSetting('icloud_signed_in_at', now());
        db.deleteSetting('icloud_renewed_at');
      });
      db.markAllDaysPending();
      lastError = null;
      retryMs = FIRST_RETRY_MS;
      try {
        await client.listZones();
      } catch (error) {
        if (error.isAuthError) {
          handleAuthError(error);
          return status();
        }
        lastError = `Could not reach iCloud: ${error.message}`;
        log(lastError);
      }
      schedule(0);
      return status();
    },

    async disconnect() {
      clearTimeout(syncTimer);
      syncTimer = null;
      await client.betweenRequests(() => {
        db.deleteSetting('icloud_web_auth_token');
        db.deleteSetting('icloud_signed_in_at');
        db.deleteSetting('icloud_renewed_at');
      });
      lastError = null;
      return status();
    },

    sync,
    keepAlive,
    status,
  };
}
