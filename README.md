# Smart Energy Consumption Management System: first release

Implements Sprint 1, Sprint 2 and Sprint 3 of the project document (14 of the 18 user stories).

## Sprint 1 – System Setup and Device Connectivity

| Story | Tasks | Where |
|---|---|---|
| S3 | Database tables for users and buildings, add / edit / delete building pages, list of buildings | Home page, building **Settings** tab |
| S4 | Rooms table linked to buildings, add / rename / delete rooms | **Rooms & Devices** tab |
| S10 | Devices table linked to rooms, add / edit / delete devices (type, name, rated power, meter channel; a new channel can be paired on the meter so the same appliance can be in every room) | **Rooms & Devices** tab |
| S1 | Service that receives and stores readings, sample readings (simulator), each reading linked to its device, connection test and error handling | **Power Reading Device** tab |

## Sprint 2 – Energy Monitoring and Device Management

| Story | Tasks | Where |
|---|---|---|
| S2 | Real-time consumption dashboard, readings update automatically (every 3 s) | **Dashboard** tab |
| S5 | Select a device and view its consumption (live power, today, daily average, last 30 days) and its history (last hour / 24 hours / 30 days) | **Device Consumption** tab → click a device, or the device selector |
| S11 | Consumption of every device sorted from highest to lowest (today / 7 days / 30 days) with share of total | **Device Consumption** tab |
| S14 | Average daily usage of the previous days, notification when today's usage is significantly higher | Dashboard (daily usage chart + alert banner), 🔔 **Notifications** page, browser notifications |

## Sprint 3 – Reports, Prediction and Smart Control

| Story | Tasks | Where |
|---|---|---|
| Login | Register and log in with email and password, each user sees only their own buildings, log out | Login / Register page, header |
| S7 | Daily report: energy per hour, cost, comparison with the average day, peak hour, rooms and devices | **Reports** tab → Daily |
| S8 | Monthly report: energy per day, cost, average day, highest day, comparison with the previous month | **Reports** tab → Monthly |
| S9 | Yearly report: energy per month, cost, highest month, comparison with the previous year | **Reports** tab → Yearly |
| S12 | Prediction of the consumption and cost by the end of the month | **Prediction** tab |
| S6 | Recommendations to save energy with the expected saving in kWh and SAR | **Recommendations** tab |
| S13 | A device with abnormal current is turned off automatically and the user is notified; manual turn off / turn on | Notifications page, device page (**Turn off / Turn on**) |

Every report can be downloaded as a CSV file.

Every "Test …" task in the sprint plans has an automated test – see [Tests](#tests).

## Structure (three-tier layered architecture)

```
simulator/   Power Reading Device simulator (external device API)          :4000
backend/     Node.js + Express                                               :5000
  src/routes/        API used by the dashboard (presentation ↔ application)
  src/services/      energyService        polling, processReading, live data, device consumption
                     usageService         daily usage, average, sudden-increase detection (S14)
                     notificationService  stores alerts for the user
                     deviceClient         gateway to the device API
                     channelService       pairs / unpairs meter channels for devices
  src/data/          repositories (only place with SQL)
  src/db.js          SQLite schema (sql.js – no native build) → backend/data/energy.db
frontend/    React + Vite + Tailwind CSS + Recharts                          :5173
tests/       automated end-to-end API tests (node:test)
```

## Run

Requires Node.js 20.19+ or 22.12+.

```bash
npm run install:all
npm run dev          # simulator + backend + frontend
```

Open http://localhost:5173 and register a new account (or log in with the demo user `demo@smartenergy.com` / `demo1234`). Simulator control panel: http://localhost:4000.

### Quick demo

0. Register or log in.
1. Add a building → **Power Reading Device** tab → URL `http://localhost:4000`, serial `PRD-1001`, key `demo-key-1001` → **Connect**.
2. **Rooms & Devices**: add rooms and devices (keep "+ New channel on meter" or pick a free channel).
3. **Dashboard**: live power, rooms, devices, today's usage.
4. **Device Consumption**: devices sorted by consumption; click one to see its history.
5. S14: in **Settings → Demo data**, generate 14 previous days with an average of e.g. `1` kWh per day. Today's usage soon goes above 150% of that average and a notification appears (banner on the dashboard, 🔔 counter, Notifications page, and a browser notification if you enabled it on the Notifications page). Generate with the field empty to get realistic history without an alert.
6. Error handling: click **Take offline** in the simulator control panel – the dashboard shows the connection error and recovers when the device is back online.
7. Reports, prediction and recommendations (S6 to S12): in **Settings → Demo data** generate 400 days of history, then open the **Reports**, **Prediction** and **Recommendations** tabs.
8. S13: in the simulator control panel click **Spike** on a channel that has a device. Within a few seconds the device is turned off, its status becomes Off and a notification appears. Use **Turn on** on the device page to switch it back on.

## How the data is processed

- The Energy Service polls every connected device every 3 s (`POLL_INTERVAL_MS`).
- Each reading is used for: the live dashboard (3-second samples kept in memory for the 10-minute chart), the `energy_readings` table (one averaged row per channel per minute, kept 30 days, linked to the device on that channel), and daily energy (power × time) in `daily_usage` (building) and `device_daily_usage` (device).
- S14 rule: average = mean of the previous 7 days that have data (at least 3 days needed). When today's usage so far is above **1.5 × average**, the Notification Service creates one alert for that building for the day. Configurable with `SUDDEN_INCREASE_FACTOR`, `AVERAGE_DAYS`, `MIN_HISTORY_DAYS`.
- Days are calendar days in the server's time zone.
- Reports (S7 to S9) are built from the stored daily usage; the hourly bars of the daily report come from the minute readings (kept 30 days). Cost = energy × tariff (`TARIFF_SAR_PER_KWH`, default 0.18 SAR per kWh). Monthly and yearly changes are compared per day, so a month that is still running is compared fairly.
- S12 rule: expected rate per day = 0.7 × average day of this month + 0.3 × average day of the previous two months. Prediction = energy of the finished days + today (at least the expected rate) + expected rate × days left.
- S6: the Recommendation Service looks at the last 7 days (biggest consumer, device type tips, devices on standby, today above average, month expected above last month) and estimates the saving of each tip.
- S13 rule: a device is abnormal when its power is above **2 × its rated power** in 2 readings in a row. The Energy Service turns its channel off through the device API, marks it Off and notifies the user. Configurable with `ABNORMAL_FACTOR`, `ABNORMAL_SAMPLES`, `AUTO_TURN_OFF=false` (alert only).
- Passwords are stored as salted scrypt hashes. Each request sends a session token (`Authorization: Bearer …`).

## Tests

```bash
npm test               # all tests
npm run test:sprint1   # Sprint 1 tests only
npm run test:sprint2   # Sprint 2 tests only
npm run test:sprint3   # Sprint 3 tests only
```

Starts its own simulator and backend on ports 4610 / 5610 with temporary data (your data is not touched) and runs:

| Sprint task | Test suite |
|---|---|
| S3 Test building registration | add, list, edit, delete, validation |
| S4 Test room management | add, duplicate name, rename, delete |
| S10 Test device management | existing channel, duplicate channel, new channel paired on meter, edit/move, delete unpairs, validation |
| S1 Test the connection end to end | wrong key, unknown serial, unreachable, connect, readings stored, offline + recovery, one device per building |
| S2 Test the real-time dashboard | readings and history update automatically, today's energy accumulates |
| S5 Test checking a specific component | live device data, hour and 30-day history |
| S11 Test the device consumption view | sorted highest → lowest for each period, shares add up to 100% |
| S14 Test the sudden increase notification | average of previous days, no alert when normal, one alert when significantly higher, mark as read |
| Test log in and register | register, log in, wrong password, duplicate email, no token, users only see their own buildings |
| S7, S8, S9 Test the reports | hourly / daily / monthly values, cost, devices and rooms, bad dates rejected |
| S12 Test the prediction | prediction between used so far and a full month, not enough data |
| S6 Test the recommendations | recommendations with priority and saving |
| S13 Test turning off a device | device turned off and notified on abnormal current, normal devices stay on |

## Simulator – device API

All device endpoints require the header `X-API-Key: <key>`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/devices/:serial/status` | Identity and health – `connect()` |
| GET | `/api/v1/devices/:serial/channels` | Measurement channels and appliances – `detectDevices()` |
| POST | `/api/v1/devices/:serial/channels` | Pair a new channel. Body `{ "label", "type", "ratedPower" }` (max 64 channels) |
| DELETE | `/api/v1/devices/:serial/channels/:channel` | Unpair a channel |
| GET | `/api/v1/devices/:serial/readings` | Voltage, total power/current, per-channel power (W), current (A), cumulative kWh – `getReadings()` |
| POST | `/api/v1/devices/:serial/channels/:channel/off` / `on` | Relay control – `turnOff()` / `turnOn()` (S13) |
| GET | `/api/v1/appliance-types` | Appliance types the device can profile (no key needed) |

Errors: `401` wrong key, `404` unknown serial or channel, `409` meter full, `503` device offline. Channels are saved in `simulator/data/state.json`.

Demo devices: `PRD-1001` / `demo-key-1001` (home), `PRD-2001` / `demo-key-2001` (office), `PRD-3001` / `demo-key-3001` (apartment).

Simulator control (testing only): `GET /sim/devices`, `POST /sim/devices/:serial/online` (body `{ "online": false }`), `POST /sim/devices/:serial/channels/:channel/toggle`, `POST /sim/devices/:serial/channels/:channel/spike`.

## Backend API

| Method | Path | Story |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` (public) | Login |
| GET, POST | `/api/me`, `/api/logout` | Login |
| GET, POST | `/api/buildings` | S3 |
| GET, PUT, DELETE | `/api/buildings/:id` | S3 |
| GET, POST, DELETE | `/api/buildings/:id/meter` (POST tests the device, then saves) | S1 |
| POST | `/api/buildings/:id/meter/test` | S1 |
| GET | `/api/buildings/:id/meter/channels` | S1 / S10 |
| GET, POST | `/api/buildings/:id/rooms` | S4 |
| PUT, DELETE | `/api/rooms/:id` | S4 |
| POST | `/api/rooms/:id/devices` (`channel`: `""`, `"new"` or an existing channel id) | S10 |
| PUT, DELETE | `/api/devices/:id` | S10 |
| GET | `/api/appliance-types` | S10 |
| GET | `/api/buildings/:id/consumption/live` | S2 |
| GET | `/api/devices/:id` | S5 |
| GET | `/api/devices/:id/consumption?range=hour\|day\|month` | S5 |
| GET | `/api/buildings/:id/devices/consumption?period=today\|7d\|30d` | S11 |
| GET | `/api/buildings/:id/usage/daily?days=14` | S14 |
| POST, DELETE | `/api/buildings/:id/usage/generate-history`, `/api/buildings/:id/usage/history` (demo data) | S14 |
| GET | `/api/alerts?unread=1&buildingId=`, `/api/alerts/unread-count` | S14 |
| POST | `/api/alerts/:id/read`, `/api/alerts/read-all` | S14 |
| GET | `/api/buildings/:id/reports/daily?date=YYYY-MM-DD` | S7 |
| GET | `/api/buildings/:id/reports/monthly?month=YYYY-MM` | S8 |
| GET | `/api/buildings/:id/reports/yearly?year=YYYY` | S9 |
| GET | `/api/buildings/:id/prediction` | S12 |
| GET | `/api/buildings/:id/recommendations` | S6 |
| POST | `/api/devices/:id/power` body `{ "on": false }` | S13 |

All paths except `/api/auth/*` need the header `Authorization: Bearer <token>`.

## Prototype notes

- Stories left for the next release: S15, S16, S17 and S18.
- To reset all data, delete `backend/data/energy.db` and `simulator/data/state.json`.
