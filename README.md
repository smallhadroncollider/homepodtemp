# homepodtemp server

Logs HomePod temperature readings to SQLite and graphs them.

- A HomeKit switch ("Temperature Trigger") turns on at a set interval and off again 3 seconds later. Use it as the "An Accessory is Controlled" trigger for a Home automation.
- The automation posts each room's temperature to `POST /api/readings`.
- The web page on port 8585 graphs the readings by minute, hour, day, week or month, and sets the interval.

## Run

```sh
npm install
npm test
npm start
```

| Variable | Default | |
| --- | --- | --- |
| `DATA_DIR` | `./data` | SQLite database and HomeKit pairing state |
| `HTTP_PORT` | `8585` | web page and API |
| `HAP_PORT` | `51900` | HomeKit accessory |
| `INTERVAL_SECONDS` | `300` | used until an interval is saved from the web page |
| `ACCESSORY_NAME` | `Temperature Trigger` | changing it after pairing creates a new accessory |
| `CLOUDKIT_CONTAINER` | unset | such as `iCloud.com.example.homepodtemp`; iCloud upload is off until this and the token are set |
| `CLOUDKIT_API_TOKEN` | unset | API token for the container |
| `CLOUDKIT_ENVIRONMENT` | `development` | `development` or `production`; each has its own API token |
| `OUTSIDE_LATITUDE` | unset | such as `51.5`; rounded to 2 decimal places (about 1 km). Outside temperature is off until this and the longitude are set |
| `OUTSIDE_LONGITUDE` | unset | such as `-0.12` |
| `TZ` | system | time zone used to group readings into days, weeks and months |

HomeKit discovery needs the container on the host network.

## Home app setup

1. Open the web page and note the pairing code.
2. Home app → Add Accessory → More Options → Temperature Trigger → enter the code.
3. Automation → Add Automation → An Accessory is Controlled → Temperature Trigger → Turns On.
4. Scroll to the bottom of the actions and choose Convert to Shortcut.
5. For each HomePod add two actions:
   - Get the state of Home → the HomePod's temperature sensor → Current Temperature
   - Get Contents of URL → `http://<server>:8585/api/readings`, Method POST, Request Body JSON, with `location` (text, the room name) and `temperature` (the value from the previous action)

## iCloud upload

Copies readings to your private CloudKit database so an app can read them away from home. Needs a paid Apple Developer account.

1. Create an iCloud container in the developer portal, or in Xcode under Signing & Capabilities → iCloud → CloudKit.
2. In CloudKit Console, choose the container and the Development environment, then create an API token with the "Post Message" sign-in callback.
3. In the same environment, under Schema → Record Types, create a record type called `RoomDay` with three String fields: `room`, `day` and `readings`. Uploads fail with `NOT_FOUND` until it exists.
4. Start the server with `CLOUDKIT_CONTAINER` and `CLOUDKIT_API_TOKEN` set.
5. Open the web page, choose Connect iCloud, sign in and tick "Keep me signed in".

Each request uses up the sign-in token and returns the next one. The current token is stored in the SQLite database, so keep `DATA_DIR` private and never run two servers from copies of it. If the sign-in ends, readings wait in SQLite until you connect again. The web page shows when it was last renewed.

Records go in the `Temperatures` zone with type `RoomDay`, one per room per UTC day:

| Field | |
| --- | --- |
| `room` | room name |
| `day` | `2026-12-23` |
| `readings` | JSON text, `[[seconds since midnight UTC, °C], ...]` |

## Outside temperature

Set `OUTSIDE_LATITUDE` and `OUTSIDE_LONGITUDE` to record the temperature outdoors as a room called `Outside`. It comes from [Open-Meteo](https://open-meteo.com) (CC BY 4.0, free for non-commercial use, no account needed), with one reading for every 15 minutes. It is a weather model's estimate for the area, not a measurement.

The first run fills in readings back to the oldest one in the database, up to 92 days. Later runs fill in anything missed while the server was off.

## API

```sh
curl -X POST http://localhost:8585/api/readings \
  -H 'content-type: application/json' \
  -d '{"location": "Dining Room", "temperature": 21.5}'
```

`temperature` can be a number or text such as `21.5°C`, `21,5` or `70°F`. It is stored in °C with the server's time. A form body with the same two fields also works.

- `GET /api/readings?bucket=minute|hour|day|week|month` – averages per location
- `GET /api/latest` – newest reading per location
- `GET /api/status` – interval, last and next trigger time, pairing code
- `GET /api/icloud` – iCloud connection and upload state
- `POST /api/icloud/sign-in` – Apple sign-in page address
- `PUT /api/icloud/token` – `{"token": "..."}`, sent by the web page after sign-in
- `DELETE /api/icloud` – disconnect; records already in iCloud stay there
- `PUT /api/settings` – `{"intervalSeconds": 300}` (10 to 86400)

## Database

`locations (id, name)`, `temperatures (id, location_id, celsius, recorded_at)` with `recorded_at` in Unix seconds, `settings (key, value)` for the interval, HomeKit identity and iCloud sign-in, and `icloud_pending_days (location_id, day, revision)` for days waiting to upload.
