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
- `PUT /api/settings` – `{"intervalSeconds": 300}` (10 to 86400)

## Database

`locations (id, name)`, `temperatures (id, location_id, celsius, recorded_at)` with `recorded_at` in Unix seconds, and `settings (key, value)` for the interval and HomeKit identity.
