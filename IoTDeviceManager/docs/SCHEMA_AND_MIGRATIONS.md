# Database Schema, Preflight & Additive Migrations

**Database name:** `IoTDeviceManager` (explicitly selected server-side from `Mongo__Database`; never accepted from browser requests).

## Existing Operational Collections (Preserved Verbatim)

| Collection | `_id` Type | Notes |
| --- | --- | --- |
| `MqttBrokers` | Numeric (`Int64`) | Encrypted passwords/CA certs (`enc:v1:...`), TLS & ACL verification flags, connection diagnostics |
| `Devices` | Numeric (`Int64`) | Unique `DeviceCode`, embedded `Mappings`, units, thresholds, concrete MQTT topics, live/retained status |
| `MqttMessages` | Numeric (`Int64`) | Full original raw payload (including malformed JSON), direction, dedup key, UTC receive time |
| `DeviceTelemetry` | Numeric (`Int64`) | Mapped numeric/boolean/null readings + raw JSON + separate `DeviceTimestampUtc` and `ReceivedAtUtc` |
| `DeviceCommands` | Numeric (`Int64`) | Unique UUID `CommandId`, `Pending → Published → Acknowledged / Failed / TimedOut`, late ACK tracking |
| `DeviceStatusHistory` | Numeric (`Int64`) | Availability transitions (`WaitingForFirstMessage`, `Online`, `Stale`, `Offline`) |
| `ApplicationLogs` | Numeric (`Int64`) | Structured operational diagnostics (never secrets) |
| `ManagerMetadata` | String (`"iot-manager-v1"`) | Atomic sequence counter (`Sequence` + `CollectionSequences`) and preserved `Seeded` flag |

All operational models use `[BsonIgnoreExtraElements]` + `[BsonExtraElements]` so unrecognized legacy properties survive updates untouched.

## Supporting Collections

`Users`, `Roles`, `Permissions`, `UserAssignments`, `Sessions`, `PasswordResetTokens`, `AuditLogs`, `Sites`, `DeviceTypes`, `AlertRules`, `Alerts`, `IngestionLeases`, `SimulationDevices`.

## Safe Preflight (Read-Only)

```bash
dotnet run --project src/Api -- preflight
```
Outputs JSON listing collections, estimated counts, `_id` BSON types, field types (never values/secrets/PII), indexes, `ManagerMetadata` state, active Super Admin count, and compatibility warnings. **Zero writes occur.**

## Additive Migration & Rollback

1. Back up Atlas first:
   ```bash
   mongodump --uri="$ConnectionStrings__Mongo" --db=IoTDeviceManager --archive=backups/pre-migration.archive --gzip
   ```
2. Preview changes & detect conflicts:
   ```bash
   dotnet run --project src/Api -- migrate --dry-run
   ```
3. Apply explicitly (never drops collections or resets sequences):
   ```bash
   dotnet run --project src/Api -- migrate --apply --confirm-migration
   ```
4. **Rollback:** Restore the pre-migration `mongodump` archive with `mongorestore --archive=backups/pre-migration.archive --gzip --drop` (only in a planned maintenance window) or revert the container image tag on Render.
