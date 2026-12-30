# Beginner Operator Manual & Complete Worked Example

## Worked Example: Farm A (`PUMP001`) & Read-Only Sensor (`ROOM02`)

1. **Sign in as Super Admin** and enable TOTP MFA under **My Profile & Security**.
2. **Create Site** — Open **Administration > Sites & Types** and create:
   - Code: `FARM_A`, Name: `Farm A`
3. **Register Private Broker** — Open **Broker Master > Add Real Broker**:
   - Host: your TLS Mosquitto broker (port `8883`), TLS enabled, upload CA cert if self-signed.
   - Enter the backend app MQTT username (`iotdm-server`) and password.
   - Click **Test Connection** (uses a temporary client ID, never disrupts live traffic).
   - After verifying your Mosquitto ACLs (`deploy/mosquitto.acl.template`), toggle **Private broker TLS + ACLs verified**.
4. **Register `PUMP001`** — Open **Devices > Add Real Device**:
   - Step 1: Site `Farm A`, Type `Water Pump`, Code `PUMP001`, Name `Main Borewell Pump`.
   - Step 2: Select your broker. Note the device-side instructions (provision a **separate** broker user `dev-pump001`).
   - Step 3: Click **Suggest concrete topics** → `devices/PUMP001/telemetry`, `status`, `command`, `ack`. Enable commands only if ready.
   - Step 4: Paste `samples/mqtt-payloads.json` → `pump001_telemetry` and click **Preview Mapping**.
   - Step 5: Save. Status starts as **Waiting for first message** (never fake online!).
5. **Register Read-Only `ROOM02`**:
   - Type `Temperature Sensor`, Code `ROOM02`, disable commands.
   - Mapping: `{"deviceId":"id","temperature":"data.tempC","humidity":"data.rh"}`.
   - Publish `{"id":"ROOM02","data":{"tempC":26.4,"rh":61}}` to `devices/ROOM02/telemetry`.
   - Open **Device Details** — verify both numeric series appear and **no control buttons** are shown.
6. **Create Scoped Users** — Open **Administration > User Master**:
   - Create `op_pump` with role **Operator** and direct device grant **ONLY `PUMP001`**.
   - Create `view_room` with role **Viewer** and direct device grant **ONLY `ROOM02`**.
   - Sign in as `op_pump`: verify `ROOM02` does **not** appear in Dashboard totals, Devices, Reports, Exports, or SignalR updates.
7. **Inspect a Command Response (Bench Testing Only)**:
   - Open `PUMP001` → click **START** → type `PUMP001` to confirm.
   - Command enters `Published` state (pump is **NOT** assumed `ON`).
   - Once firmware/bench client publishes `{"deviceId":"PUMP001","commandId":"<uuid>","status":"SUCCESS","pumpStatus":"ON"}` to `devices/PUMP001/ack`, the command updates to **Acknowledged**.
   - If no reply arrives within 30s, it transitions to **TimedOut** (unknown outcome). Late replies are flagged `Late ACK` without overwriting current state.

## Troubleshooting

| Symptom | Cause & Fix |
| --- | --- |
| Device stuck in `Waiting for first message` | No non-retained live message has arrived on its exact case-sensitive `TelemetryTopic`. Check **Connection Diagnostics** for `Last Identifier Mismatch` or `Last Parse Error`. |
| Broker test says `DestinationBlocked` | Cloud metadata (`169.254.169.254`), loopback, or private IP blocked by `DestinationGuard`. In local dev set `Mqtt__AllowLoopbackDestinations=true`. |
| Broker shows `Re-enter Creds` | Active `Security__CredentialEncryptionKey` does not match the key used when saving the password. Re-enter password or restore the original key. |
| Real command returns 403 | Verify: (1) `Safety__RealCommandsEnabled=true`, (2) Broker TLS + ACL checkbox verified, (3) Device `EquipmentReady` checked, (4) Device status is fresh/online, (5) User holds `commands.Start`/`Stop`. |
| `401 CSRF token missing or invalid` | Reload the page to refresh the HttpOnly session and `iotdm_csrf` cookie. |
