import { DatabaseSync } from 'node:sqlite';

export const BUCKETS = {
  minute: { seconds: 60, rangeSeconds: 6 * 60 * 60 },
  hour: { seconds: 60 * 60, rangeSeconds: 3 * 24 * 60 * 60 },
  day: { seconds: 24 * 60 * 60, rangeSeconds: 60 * 24 * 60 * 60 },
  week: { seconds: 7 * 24 * 60 * 60, rangeSeconds: 365 * 24 * 60 * 60 },
  month: { seconds: 31 * 24 * 60 * 60, rangeSeconds: 5 * 365 * 24 * 60 * 60 },
};

const BUCKET_SQL = {
  minute: `
    SELECT l.id AS location_id, l.name AS location,
           strftime('%Y-%m-%dT%H:%M', t.recorded_at, 'unixepoch', 'localtime') AS bucket,
           CAST(AVG(t.recorded_at) AS INTEGER) AS at,
           AVG(t.celsius) AS avg, MIN(t.celsius) AS min, MAX(t.celsius) AS max, COUNT(*) AS count
    FROM temperatures t JOIN locations l ON l.id = t.location_id
    WHERE t.recorded_at >= ?
    GROUP BY l.id, bucket
    ORDER BY l.id, bucket`,
  hour: `
    SELECT l.id AS location_id, l.name AS location,
           strftime('%Y-%m-%dT%H:00', t.recorded_at, 'unixepoch', 'localtime') AS bucket,
           CAST(AVG(t.recorded_at) AS INTEGER) AS at,
           AVG(t.celsius) AS avg, MIN(t.celsius) AS min, MAX(t.celsius) AS max, COUNT(*) AS count
    FROM temperatures t JOIN locations l ON l.id = t.location_id
    WHERE t.recorded_at >= ?
    GROUP BY l.id, bucket
    ORDER BY l.id, bucket`,
  day: `
    SELECT l.id AS location_id, l.name AS location,
           strftime('%Y-%m-%dT00:00', t.recorded_at, 'unixepoch', 'localtime') AS bucket,
           CAST(AVG(t.recorded_at) AS INTEGER) AS at,
           AVG(t.celsius) AS avg, MIN(t.celsius) AS min, MAX(t.celsius) AS max, COUNT(*) AS count
    FROM temperatures t JOIN locations l ON l.id = t.location_id
    WHERE t.recorded_at >= ?
    GROUP BY l.id, bucket
    ORDER BY l.id, bucket`,
  week: `
    SELECT l.id AS location_id, l.name AS location,
           strftime('%Y-%m-%dT00:00', t.recorded_at, 'unixepoch', 'localtime', 'weekday 0', '-6 days') AS bucket,
           CAST(AVG(t.recorded_at) AS INTEGER) AS at,
           AVG(t.celsius) AS avg, MIN(t.celsius) AS min, MAX(t.celsius) AS max, COUNT(*) AS count
    FROM temperatures t JOIN locations l ON l.id = t.location_id
    WHERE t.recorded_at >= ?
    GROUP BY l.id, bucket
    ORDER BY l.id, bucket`,
  month: `
    SELECT l.id AS location_id, l.name AS location,
           strftime('%Y-%m-01T00:00', t.recorded_at, 'unixepoch', 'localtime') AS bucket,
           CAST(AVG(t.recorded_at) AS INTEGER) AS at,
           AVG(t.celsius) AS avg, MIN(t.celsius) AS min, MAX(t.celsius) AS max, COUNT(*) AS count
    FROM temperatures t JOIN locations l ON l.id = t.location_id
    WHERE t.recorded_at >= ?
    GROUP BY l.id, bucket
    ORDER BY l.id, bucket`,
};

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
    CREATE TABLE IF NOT EXISTS temperatures (
      id INTEGER PRIMARY KEY,
      location_id INTEGER NOT NULL REFERENCES locations(id),
      celsius REAL NOT NULL,
      recorded_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS temperatures_location_recorded_at
      ON temperatures (location_id, recorded_at);
    CREATE INDEX IF NOT EXISTS temperatures_recorded_at
      ON temperatures (recorded_at);
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS icloud_pending_days (
      location_id INTEGER NOT NULL REFERENCES locations(id),
      day TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (location_id, day)
    );
  `);

  const insertLocation = db.prepare('INSERT OR IGNORE INTO locations (name) VALUES (?)');
  const selectLocation = db.prepare('SELECT id, name FROM locations WHERE name = ?');
  const insertTemperature = db.prepare(
    'INSERT INTO temperatures (location_id, celsius, recorded_at) VALUES (?, ?, ?)',
  );
  const selectLatest = db.prepare(`
    SELECT l.id AS location_id, l.name AS location, t.celsius, t.recorded_at
    FROM locations l
    JOIN temperatures t ON t.id = (
      SELECT id FROM temperatures
      WHERE location_id = l.id
      ORDER BY recorded_at DESC, id DESC
      LIMIT 1
    )
    ORDER BY l.id`);
  const selectFirstReadingAt = db.prepare('SELECT MIN(recorded_at) AS at FROM temperatures');
  const selectLastReadingAt = db.prepare(`
    SELECT MAX(t.recorded_at) AS at
    FROM temperatures t JOIN locations l ON l.id = t.location_id
    WHERE l.name = ?`);
  const selectSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
  const upsertSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  );
  const deleteSetting = db.prepare('DELETE FROM settings WHERE key = ?');
  const markDayPending = db.prepare(`
    INSERT INTO icloud_pending_days (location_id, day)
    VALUES (?, strftime('%Y-%m-%d', ?, 'unixepoch'))
    ON CONFLICT (location_id, day) DO UPDATE SET revision = revision + 1`);
  const markAllDaysPending = db.prepare(`
    INSERT INTO icloud_pending_days (location_id, day)
    SELECT DISTINCT location_id, strftime('%Y-%m-%d', recorded_at, 'unixepoch')
    FROM temperatures
    WHERE true
    ON CONFLICT (location_id, day) DO UPDATE SET revision = revision + 1`);
  const selectPendingDays = db.prepare(`
    SELECT p.location_id, l.name AS location, p.day, p.revision
    FROM icloud_pending_days p JOIN locations l ON l.id = p.location_id
    ORDER BY p.day DESC, p.location_id
    LIMIT ?`);
  const countPendingDays = db.prepare('SELECT COUNT(*) AS count FROM icloud_pending_days');
  const deletePendingDay = db.prepare(
    'DELETE FROM icloud_pending_days WHERE location_id = ? AND day = ? AND revision = ?',
  );
  const selectDayReadings = db.prepare(`
    SELECT recorded_at, celsius
    FROM temperatures
    WHERE location_id = ? AND recorded_at >= ? AND recorded_at < ?
    ORDER BY recorded_at, id`);
  const selectBuckets = {
    minute: db.prepare(BUCKET_SQL.minute),
    hour: db.prepare(BUCKET_SQL.hour),
    day: db.prepare(BUCKET_SQL.day),
    week: db.prepare(BUCKET_SQL.week),
    month: db.prepare(BUCKET_SQL.month),
  };

  return {
    addReading(location, celsius, recordedAt) {
      insertLocation.run(location);
      const row = selectLocation.get(location);
      markDayPending.run(row.id, recordedAt);
      insertTemperature.run(row.id, celsius, recordedAt);
      return { location: row.name, celsius, recorded_at: recordedAt };
    },

    latest() {
      return selectLatest.all().map((row) => ({ ...row }));
    },

    firstReadingAt() {
      return selectFirstReadingAt.get().at;
    },

    lastReadingAt(location) {
      return selectLastReadingAt.get(location).at;
    },

    series(bucket, now) {
      const since = now - BUCKETS[bucket].rangeSeconds;
      const rows = selectBuckets[bucket].all(since);
      const locations = [];
      for (const row of rows) {
        let entry = locations[locations.length - 1];
        if (!entry || entry.id !== row.location_id) {
          entry = { id: row.location_id, name: row.location, points: [] };
          locations.push(entry);
        }
        entry.points.push({
          t: row.bucket,
          at: row.at,
          avg: Math.round(row.avg * 100) / 100,
          min: row.min,
          max: row.max,
          count: row.count,
        });
      }
      return { bucket, since, locations };
    },

    getSetting(key) {
      const row = selectSetting.get(key);
      return row ? row.value : null;
    },

    setSetting(key, value) {
      upsertSetting.run(key, String(value));
    },

    deleteSetting(key) {
      deleteSetting.run(key);
    },

    markAllDaysPending() {
      markAllDaysPending.run();
    },

    pendingDays(limit) {
      return selectPendingDays.all(limit).map((row) => ({ ...row }));
    },

    pendingDayCount() {
      return countPendingDays.get().count;
    },

    clearPendingDay(locationId, day, revision) {
      deletePendingDay.run(locationId, day, revision);
    },

    dayReadings(locationId, day) {
      const midnight = Date.parse(`${day}T00:00:00Z`) / 1000;
      return selectDayReadings
        .all(locationId, midnight, midnight + 24 * 60 * 60)
        .map((row) => ({ ...row }));
    },

    close() {
      db.close();
    },
  };
}
