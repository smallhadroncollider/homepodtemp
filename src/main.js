import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from './db.js';
import { createHttpServer } from './http.js';
import { createICloudSync } from './icloud.js';
import { createTriggerSwitch, generatePincode, generateUsername } from './homekit.js';
import { createOutsideTracker, parseCoordinate } from './outside.js';
import { createTicker, parseIntervalSeconds } from './ticker.js';

const dataDir = process.env.DATA_DIR ?? './data';
const httpPort = Number(process.env.HTTP_PORT ?? 8585);
const hapPort = Number(process.env.HAP_PORT ?? 51900);
const accessoryName = process.env.ACCESSORY_NAME ?? 'Temperature Trigger';
const cloudKitContainer = process.env.CLOUDKIT_CONTAINER ?? '';
const cloudKitApiToken = process.env.CLOUDKIT_API_TOKEN ?? '';
const cloudKitEnvironment = process.env.CLOUDKIT_ENVIRONMENT ?? 'development';
const outsideLatitude = parseCoordinate(process.env.OUTSIDE_LATITUDE, 90);
const outsideLongitude = parseCoordinate(process.env.OUTSIDE_LONGITUDE, 180);
const defaultIntervalSeconds = parseIntervalSeconds(process.env.INTERVAL_SECONDS ?? '300') ?? 300;

mkdirSync(join(dataDir, 'hap'), { recursive: true });

const db = openDatabase(join(dataDir, 'temperatures.db'));

let pincode = db.getSetting('homekit_pincode');
if (pincode === null) {
  pincode = generatePincode();
  db.setSetting('homekit_pincode', pincode);
}

let username = db.getSetting('homekit_username');
if (username === null) {
  username = generateUsername();
  db.setSetting('homekit_username', username);
}

const intervalSeconds =
  parseIntervalSeconds(db.getSetting('interval_seconds')) ?? defaultIntervalSeconds;

let icloud = null;
if (cloudKitContainer !== '' && cloudKitApiToken !== '') {
  icloud = createICloudSync({
    db,
    container: cloudKitContainer,
    environment: cloudKitEnvironment,
    apiToken: cloudKitApiToken,
  });
}

let outside = null;
if (outsideLatitude !== null && outsideLongitude !== null) {
  outside = createOutsideTracker({
    db,
    latitude: outsideLatitude,
    longitude: outsideLongitude,
    onReadings() {
      if (icloud !== null) {
        icloud.readingAdded();
      }
    },
  });
}

const trigger = createTriggerSwitch({ name: accessoryName, pulseMs: 3000 });
const ticker = createTicker({ intervalSeconds, onTick: () => trigger.pulse() });
const server = createHttpServer({
  db,
  ticker,
  homekit: { name: accessoryName, pincode },
  icloud,
});

await trigger.publish({ storagePath: join(dataDir, 'hap'), username, pincode, port: hapPort });
ticker.start();
if (icloud !== null) {
  icloud.start();
}
if (outside !== null) {
  outside.start();
}
server.listen(httpPort, () => {
  console.log(`HTTP on :${httpPort}, HomeKit "${accessoryName}" on :${hapPort}, pairing code ${pincode}`);
  console.log(`Trigger fires every ${intervalSeconds}s`);
});

async function shutdown() {
  ticker.stop();
  if (outside !== null) {
    outside.stop();
  }
  server.close();
  await trigger.unpublish();
  if (icloud !== null) {
    await icloud.stop();
  }
  db.close();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
