# IoTDeviceManager

A secure, mobile-friendly full-stack application for registering **real physical IoT devices**, connecting **genuine MQTT brokers**, observing **live sensor telemetry** over SignalR, and issuing **safety-gated commands** with full RBAC (User Master, Role Master, Permission Matrix, Site/Broker/Device Scoping).

> **Real-only by default:** No fabricated readings, devices, brokers, or counts are ever shown. Optional simulation is strictly off (`Simulators__Enabled=false`) and real actuation is strictly off (`Safety__RealCommandsEnabled=false`).

## Architecture & Render Deployment Topology

Render Web Services expose HTTP/HTTPS only — they **cannot** host a raw TCP MQTT broker. The ASP.NET Core worker acts as an **outbound MQTT client** to your separately hosted private TLS broker:

```text
  [ Browser (HTTPS / WSS) ]
             │
             ▼
  [ Render Web Service (Single Docker Container) ]
     ├─ React + TypeScript + Vite SPA (wwwroot/)
     ├─ ASP.NET Core 10 REST API (/api/v1/*)
     ├─ SignalR Hub (/hubs/iot)
     └─ MQTT Worker (Outbound client, fenced lease)
        │                                  │
        ▼ (TLS 8883)                       ▼ (TLS SRV)
  [ Private MQTT Broker ]          [ MongoDB Atlas ]
    (Eclipse Mosquitto /             DB: IoTDeviceManager
     Managed TLS Broker)             (Operational + RBAC)
        ▲
        │ (TLS 8883, per-device credentials & ACLs)
  [ Physical ESP32 Devices ]
```

> **Important:** `localhost` on Render refers to the container itself. Never configure `localhost` or plaintext port `1883` for a remote broker in production.

## Repository Layout

| Path | Purpose |
| --- | --- |
| `src/Api/` | ASP.NET Core 10 Web API, MongoDB.Driver, MQTTnet worker, SignalR hub, CLI commands |
| `src/Web/` | React 19, TypeScript (strict), Vite, React Router, TanStack Query, RHF, Zod, Bootstrap 5, Chart.js |
| `tests/IoTDeviceManager.Tests/` | xUnit unit tests + disposable MongoDB & Mosquitto integration tests |
| `deploy/` | `docker-compose.test.yml`, hardened Mosquitto TLS & ACL templates |
| `samples/` | Acceptance MQTT JSON payloads & ESP32/Wokwi TLS reference sketch |
| `docs/` | Role matrix, schema & migrations, deployment & rollback guide, beginner operator manual |
| `Dockerfile` | Multi-stage non-root production container serving SPA + API on one origin |
| `render.yaml` | Validated Render Blueprint with safe defaults and private secret placeholders |

## Quick Start (Local Development & Testing)

### 1. Start disposable local MongoDB & Mosquitto (test-only)
```bash
docker compose -f deploy/docker-compose.test.yml up -d
```

### 2. Generate an AES-256-GCM credential encryption key
```bash
export Security__CredentialEncryptionKey=$(dotnet run --project src/Api -- generate-key)
export ConnectionStrings__Mongo="mongodb://127.0.0.1:27019"
export Mongo__Database="IoTDeviceManager"
```

### 3. Run read-only preflight (zero writes, no index creation, no seeds)
```bash
dotnet run --project src/Api -- preflight
```

### 4. Explicitly initialize database (empty DB) & bootstrap first Super Admin
```bash
dotnet run --project src/Api -- init --confirm-init

# Option A: create via password environment variable (no default password!)
BOOTSTRAP_ADMIN_PASSWORD='YourStrong!Password1' \
  dotnet run --project src/Api -- bootstrap-admin \
  --username admin --email admin@example.com --display-name "Site Admin"

# Option B: generate a 24-hour one-time setup invite link
dotnet run --project src/Api -- bootstrap-admin \
  --username admin --email admin@example.com --create-invite
```

### 5. Run the Backend & Frontend
```bash
# Terminal 1 — ASP.NET Core 10 API (development mode)
export ASPNETCORE_ENVIRONMENT=Development
export App__ReadOnly=false
export Mqtt__IngestionEnabled=true
export Mqtt__AllowLoopbackDestinations=true
dotnet run --project src/Api --urls http://0.0.0.0:8080

# Terminal 2 — Vite React dev server (proxies /api and /hubs to :8080)
cd src/Web && npm ci && npm run dev
```

## Safe Default Environment Variables

```env
Mongo__Database=IoTDeviceManager
ConnectionStrings__Mongo=<set as a private server secret>
Security__CredentialEncryptionKey=<base64-32-byte-key>
App__ReadOnly=true
Mqtt__IngestionEnabled=false
Simulators__Enabled=false
Safety__RealCommandsEnabled=false
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the explicit step-by-step activation sequence, Atlas setup, key ring durability, Render free-tier sleep caveats, and rollback procedures.

## Running Automated Tests

```bash
# Frontend checks
cd src/Web
npm run typecheck
npm run lint
npm test
npm run build

# Backend unit + live disposable MongoDB/Mosquitto integration tests
cd ../..
TEST_MONGO_URI="mongodb://127.0.0.1:27019" \
TEST_MQTT_HOST="127.0.0.1" \
TEST_MQTT_PORT="18883" \
dotnet test tests/IoTDeviceManager.Tests/IoTDeviceManager.Tests.csproj
```

## Documentation

- [Role & Permission Matrix](docs/ROLE_MATRIX.md)
- [Database Schema, Preflight & Additive Migrations](docs/SCHEMA_AND_MIGRATIONS.md)
- [Deployment, Atlas Security, Render Operations & Rollback](docs/DEPLOYMENT.md)
- [Beginner Operator Manual & Complete Worked Example](docs/OPERATOR_MANUAL.md)
