# Deployment Guide (Render + MongoDB Atlas + Private MQTT Broker)

## 1. MongoDB Atlas Setup
1. Create a database user with **least privilege** (`readWrite` on database `IoTDeviceManager` only — never Atlas Admin).
2. Configure Atlas Network Access to allow outbound IPs from your chosen Render region (avoid `0.0.0.0/0` in production if static egress IPs are available).
3. Copy the `mongodb+srv://...` connection string into Render as a **private secret** (`ConnectionStrings__Mongo`).

## 2. Generate Durable Secrets
```bash
# AES-256-GCM master key (store securely — changing it marks existing broker passwords for re-entry!)
dotnet run --project src/Api -- generate-key
```
Set `Security__CredentialEncryptionKey` in Render environment variables. Never commit it to Git or `VITE_*` variables.

## 3. Environment Variables Table

| Variable | Example / Default | Secret? | Purpose |
| --- | --- | :---: | --- |
| `Mongo__Database` | `IoTDeviceManager` | No | Explicitly selected DB name |
| `ConnectionStrings__Mongo` | `mongodb+srv://...` | **Yes** | Atlas connection string |
| `Security__CredentialEncryptionKey` | `<base64-32-bytes>` | **Yes** | Encrypts MQTT passwords & MFA secrets |
| `Security__CookieSecure` | `true` | No | HTTPS-only session cookies |
| `App__ReadOnly` | `true` | No | Safe initial launch protection |
| `Mqtt__IngestionEnabled` | `false` | No | Enable only after compatibility check |
| `Mqtt__AllowPrivateDestinations` | `false` | No | Keep `false` on public cloud unless private VPC |
| `Mqtt__AllowLoopbackDestinations` | `false` | No | Always `false` in production |
| `Mqtt__AllowedBrokerHosts` | `mqtt.yourdomain.com` | No | Recommended host allowlist |
| `Simulators__Enabled` | `false` | No | Keep `false` for real-only deployments |
| `Safety__RealCommandsEnabled` | `false` | No | Enable only after TLS + ACL + interlock verification |
| `OpenApi__Mode` | `AdminOnly` | No | `Off`, `AdminOnly`, or `DevOnly` |

## 4. Explicit Activation Sequence
1. Deploy with safe defaults (`App__ReadOnly=true`, `Mqtt__IngestionEnabled=false`, `Safety__RealCommandsEnabled=false`).
2. Run `preflight` against Atlas and verify schema compatibility.
3. Run `init --confirm-init` (empty DB) or `migrate --dry-run` → `migrate --apply --confirm-migration` (populated DB).
4. Run `bootstrap-admin` once (using `--create-invite` or `--password-env`).
5. Sign in, enable MFA on Super Admin, create sites and configure your real TLS broker with **Test Connection**.
6. Set `App__ReadOnly=false` and `Mqtt__IngestionEnabled=true` and redeploy.
7. Only after physical interlocks, per-device ACLs, and emergency stops are verified, enable `Safety__RealCommandsEnabled=true`.

## 5. Render Free-Tier Limitations (Read Carefully)
- Render Free Web Services **sleep after inactivity** (~15 minutes without HTTP traffic).
- While sleeping, the outbound MQTT worker **disconnects** — live telemetry gaps and missed events will occur.
- Use an **always-on Starter/Standard Render service** (or dedicated worker) for continuous 24/7 ingestion. Never provision paid resources without owner approval.
- Do not rely on container disk for databases, sessions, encryption keys, or exports — everything durable lives in MongoDB Atlas.
