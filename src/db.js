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
  const selectSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
  const upsertSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  );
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
      insertTemperature.run(row.id, celsius, recordedAt);
      return { location: row.name, celsius, recorded_at: recordedAt };
    },

    latest() {
      return selectLatest.all().map((row) => ({ ...row }));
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

    close() {
      db.close();
    },
  };
}
