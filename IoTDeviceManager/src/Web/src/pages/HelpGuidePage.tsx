import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/UiPrimitives';

interface GuideStep {
  num: number;
  text: string;
}

interface FieldRow {
  field: string;
  example: string;
  note: string;
}

interface CodeSnippet {
  title: string;
  code: string;
}

type GuideCategory = 'all' | 'setup' | 'pump' | 'ops' | 'admin' | 'prefs';

interface GuideSection {
  id: string;
  category: Exclude<GuideCategory, 'all'>;
  icon: string;
  badge: string;
  route: string;
  routeLabel: string;
  image: string;
  imageAlt: string;
  title: string;
  summary: string;
  steps: GuideStep[];
  fields?: FieldRow[];
  snippets?: CodeSnippet[];
  tip?: string;
}

const CATEGORIES: { key: GuideCategory; label: string; icon: string }[] = [
  { key: 'all', label: 'All Guides', icon: 'bi-grid' },
  { key: 'setup', label: 'Site, Type & Broker Forms', icon: 'bi-building-gear' },
  { key: 'pump', label: 'Pump / Device Wizard (1–5)', icon: 'bi-droplet' },
  { key: 'ops', label: 'Live Control & Bench', icon: 'bi-activity' },
  { key: 'admin', label: 'Users, Roles & Safety', icon: 'bi-shield-lock' },
  { key: 'prefs', label: 'Themes & Profile', icon: 'bi-palette' },
];

const PUMP_QUICK_FLOW = [
  { num: 1, target: 'site-form', label: 'Add Site' },
  { num: 2, target: 'device-type-form', label: 'Device Type' },
  { num: 3, target: 'broker-form', label: 'MQTT Broker' },
  { num: 4, target: 'wizard-step1', label: 'Step 1: Identity' },
  { num: 5, target: 'wizard-step2', label: 'Step 2: Broker' },
  { num: 6, target: 'wizard-step3', label: 'Step 3: Topics' },
  { num: 7, target: 'wizard-step4', label: 'Step 4: JSON Map' },
  { num: 8, target: 'wizard-step5', label: 'Step 5: Review' },
  { num: 9, target: 'pump-control', label: 'Live Pump Control' },
];

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'dashboard',
    category: 'ops',
    icon: 'bi-speedometer2',
    badge: 'Overview',
    route: '/',
    routeLabel: 'Open Dashboard',
    image: '/help/01-dashboard.png',
    imageAlt: 'Operations Dashboard with numbered markers on sidebar navigation, Actuation Safe badge, KPI cards, and Quick Theme switcher',
    title: '1. Operations Dashboard Overview',
    summary: 'Real-time overview of connected brokers, online/offline devices, running pumps, faults, alerts, and 24-hour MQTT traffic — with zero fabricated numbers.',
    steps: [
      { num: 1, text: 'Use the left Sidebar to open each dedicated module (Devices, Broker Master, Site Master, Device Types, User Master, Role Master, Themes, and Help).' },
      { num: 2, text: 'Check the top Safety pill: "Actuation Safe" confirms physical relay commands are locked off until explicitly armed.' },
      { num: 3, text: 'Review live KPI cards scoped to your assigned sites and devices.' },
      { num: 4, text: 'Click "Theme" in the top bar anytime to switch between 10 saved enterprise themes.' },
    ],
    tip: 'If a device stays in "Waiting for first message", its form is saved correctly and it is waiting for real MQTT telemetry from hardware or the Virtual Bench.',
  },
  {
    id: 'site-form',
    category: 'setup',
    icon: 'bi-geo-alt',
    badge: 'Setup Step 1 · Inner Form',
    route: '/admin/sites/new',
    routeLabel: 'Open Add Site Form',
    image: '/help/02-site-form.png',
    imageAlt: 'Add New Site inner form with numbered markers on Site Code/Name, Location/Timezone, Use Current GPS, Latitude/Longitude, and Create Site button',
    title: '2. How to Set Up a Site (Add / Edit Site Form)',
    summary: 'Create a physical farm, borewell, plant, or room first. Both brokers and devices attach to sites, and user access can be scoped per site.',
    steps: [
      { num: 1, text: 'Enter a unique uppercase Site Code (e.g., FARM_A) and a clear Site Name (e.g., Farm A (North Borewell)).' },
      { num: 2, text: 'Enter the physical Location / Address and choose the correct Timezone (e.g., Asia/Kolkata) so reports display local time accurately.' },
      { num: 3, text: 'Click "Use Current GPS" to automatically fill your browser\'s latitude and longitude coordinates.' },
      { num: 4, text: 'Or manually type Latitude (23.0225) and Longitude (72.5714). Saved coordinates display a clickable Google Maps link on the Site list.' },
      { num: 5, text: 'Click "Create Site". You can later edit or safely delete empty sites from Site Master (sites linked to active devices/brokers are protected).' },
    ],
    fields: [
      { field: 'Site Code *', example: 'FARM_A', note: 'Unique short code, letters/numbers/underscores.' },
      { field: 'Site Name *', example: 'Farm A (North Borewell)', note: 'Shown in dropdowns, Dashboard filters & Site Master.' },
      { field: 'Location / Address', example: 'Ahmedabad, Gujarat', note: 'Human-readable plant or field address.' },
      { field: 'Timezone', example: 'Asia/Kolkata', note: 'Display timezone (all records are stored in UTC).' },
      { field: 'Latitude / Longitude', example: '23.0225, 72.5714', note: 'Optional GPS coordinates (auto-fill via Use Current GPS).' },
    ],
  },
  {
    id: 'device-type-form',
    category: 'setup',
    icon: 'bi-tags',
    badge: 'Setup Step 2 · Inner Form',
    route: '/admin/device-types/new',
    routeLabel: 'Open New Device Type Form',
    image: '/help/03-device-type-form.png',
    imageAlt: 'New Dynamic Device Type form with markers on Type Code/Name/Category, Supports Actuation Commands toggle, Permitted Commands, Units/Mappings JSON, and Create button',
    title: '3. How to Create a Dynamic Device Type (Pump, Sensor, Meter)',
    summary: 'Define reusable templates dynamically with zero code changes. When you pick "Water Pump" in the Device Wizard, its commands, units, and JSON field mappings auto-fill.',
    steps: [
      { num: 1, text: 'Fill Type Code (e.g., WATER_PUMP), Display Name (Water Pump), and Category (Actuator for pumps/motors/relays, Sensor for temp/level, Meter for energy).' },
      { num: 2, text: 'Toggle ON "Supports Actuation Commands" ONLY for controllable hardware such as Water Pumps, Motors, or Relays (leave OFF for read-only sensors).' },
      { num: 3, text: 'List comma-separated Permitted Commands (e.g., START, STOP, RESET_FAULT).' },
      { num: 4, text: 'Define Default Units JSON (displayed on KPI cards & charts) and Default Field Mappings JSON (maps app field names to incoming JSON dot paths).' },
      { num: 5, text: 'Click "Create Device Type". It immediately appears inside the Add Real Device wizard.' },
    ],
    fields: [
      { field: 'Type Code *', example: 'WATER_PUMP', note: 'Unique identifier stored on the template.' },
      { field: 'Category', example: 'Actuator', note: 'Actuator, Sensor, Meter, or Custom.' },
      { field: 'Supports Commands', example: 'ON (Pump) / OFF (Sensor)', note: 'Blocks actuation controls for read-only sensors.' },
      { field: 'Permitted Commands', example: 'START, STOP, RESET_FAULT', note: 'Comma-separated command buttons allowed.' },
    ],
    snippets: [
      {
        title: 'Water Pump — Default Units & Mappings JSON',
        code: `// Default Units (JSON)\n{\n  "voltage": "V",\n  "current": "A",\n  "pressure": "bar",\n  "flowRate": "L/min",\n  "waterLevel": "%",\n  "motorTemperature": "°C"\n}\n\n// Default Field Mappings (JSON)\n{\n  "deviceId": "deviceId",\n  "pumpStatus": "pumpStatus",\n  "voltage": "voltage",\n  "current": "current",\n  "pressure": "pressure",\n  "flowRate": "flowRate",\n  "waterLevel": "waterLevel",\n  "motorTemperature": "motorTemperature"\n}`,
      },
    ],
  },
  {
    id: 'broker-form',
    category: 'setup',
    icon: 'bi-diagram-3',
    badge: 'Setup Step 3 · Inner Form',
    route: '/brokers/new',
    routeLabel: 'Open Add Broker Form',
    image: '/help/04-broker-form.png',
    imageAlt: 'Add Real MQTT Broker form with markers on Broker Name/Site/Client ID, Host/Port/Version/Transport, Username/Password, Private TLS ACL toggle, and Create Broker button',
    title: '4. How to Configure a Real MQTT Broker',
    summary: 'Connect your private Mosquitto, EMQX, or HiveMQ Cloud broker over TLS. Credentials are encrypted with durable keys and never echoed back.',
    steps: [
      { num: 1, text: 'Enter Broker Name, assign its Site (e.g., Farm A), and leave Client ID blank to auto-generate a unique server ID.' },
      { num: 2, text: 'Enter Hostname or IP (e.g., mqtt.yourplant.com), Port 8883 (TLS), MQTT Version (3.1.1 or 5.0), and Transport (TCP / TLS or WebSocket).' },
      { num: 3, text: 'Enter the dedicated Application Username and Password created on the broker for this backend server (do NOT share this password with ESP32 devices).' },
      { num: 4, text: 'Keep "Enable TLS encryption" ON. Toggle "Private broker TLS + ACLs verified" ONLY after confirming per-device ACLs and private TLS are configured — this is required for real hardware actuation.' },
      { num: 5, text: 'Click "Create Broker", then on Broker Master use "Test" (uses a temporary client ID) and "Connect".' },
    ],
    fields: [
      { field: 'Hostname / Port', example: 'mqtt.example.com : 8883', note: 'Never expose plaintext port 1883 to the public internet.' },
      { field: 'Application Username', example: 'iotdm-server', note: 'Server-side account with subscribe/publish ACLs.' },
      { field: 'Custom CA Cert PEM', example: '-----BEGIN CERTIFICATE-----', note: 'Paste only if your broker uses a private CA.' },
      { field: 'Keep-Alive / Timeout', example: '60s / 15s', note: 'Standard MQTT connection tuning.' },
    ],
    tip: 'When editing an existing broker, leaving Password blank keeps the stored encrypted password. Changing Host or Port requires re-entering the password for security.',
  },
  {
    id: 'wizard-step1',
    category: 'pump',
    icon: 'bi-1-circle',
    badge: 'Pump Wizard · Step 1 of 5',
    route: '/devices/new',
    routeLabel: 'Start Device Wizard',
    image: '/help/05-wizard-step1-identity.png',
    imageAlt: 'Add Real Device Wizard Step 1 showing 5-step progress tabs, Site selector, Device Type selector, Unique Device Code PUMP001, and Next Step button',
    title: '5. Configure Water Pump — Step 1: Identity & Type',
    summary: 'Name your physical pump, assign its Site, and select the Water Pump Device Type so defaults auto-populate in later steps.',
    steps: [
      { num: 1, text: 'Use the 5-step bar to see your progress (Identity → Broker → Topics & Safety → Field Mapping → Review).' },
      { num: 2, text: 'Select the Site you created earlier (e.g., Farm A (North Borewell)).' },
      { num: 3, text: 'Select Device Type → "Water Pump (Actuator · Cmds)". Click "+ New" to quick-create a type, or "Manage" to open Device Types.' },
      { num: 4, text: 'Enter a Unique Device Code (e.g., PUMP001) — this exact ID is used in MQTT topics and matched inside incoming JSON.' },
      { num: 5, text: 'Fill Display Name (Main Borewell Pump), Location, optional Serial/Model/Firmware, leave "Bench / Simulated Device" OFF for real hardware, and click "Next Step".' },
    ],
  },
  {
    id: 'wizard-step2',
    category: 'pump',
    icon: 'bi-2-circle',
    badge: 'Pump Wizard · Step 2 of 5',
    route: '/devices/new',
    routeLabel: 'Open Device Wizard',
    image: '/help/06-wizard-step2-broker.png',
    imageAlt: 'Add Real Device Wizard Step 2 showing MQTT Broker selector, device-side connection instructions box, and Next Step button',
    title: '6. Configure Water Pump — Step 2: Select Broker & Device Setup',
    summary: 'Link the pump to an actual MQTT broker and copy the exact connection instructions for your ESP32 / PLC firmware.',
    steps: [
      { num: 1, text: 'Pick the configured MQTT Broker (e.g., EMQX Private TLS).' },
      { num: 2, text: 'Copy the Device-Side Connection Instructions shown below (Host, Port, TLS requirement, Client ID pattern, and topic permissions). Provision a SEPARATE broker account for the ESP32 — never give firmware the app password.' },
      { num: 3, text: 'Click "Next Step" to configure MQTT topics and safety intervals.' },
    ],
    tip: 'If the broker uses a self-signed private CA, flash that same CA certificate onto your ESP32 firmware so TLS verification succeeds.',
  },
  {
    id: 'wizard-step3',
    category: 'pump',
    icon: 'bi-3-circle',
    badge: 'Pump Wizard · Step 3 of 5',
    route: '/devices/new',
    routeLabel: 'Open Device Wizard',
    image: '/help/07-wizard-step3-topics.png',
    imageAlt: 'Add Real Device Wizard Step 3 showing Telemetry Topic, Command Topic, Acknowledgement Topic, QoS, Heartbeat Timeout, and Enable command capabilities toggle',
    title: '7. Configure Water Pump — Step 3: MQTT Topics & Safety',
    summary: 'Configure exact case-sensitive MQTT topics, QoS level, heartbeat timeout, and whether commands are enabled.',
    steps: [
      { num: 1, text: 'Set Telemetry Topic (where the pump publishes sensor JSON). Click "Suggest concrete topics for PUMP001" to auto-fill all 4 standard topics.' },
      { num: 2, text: 'Set Command Topic (where this app publishes START/STOP commands for the ESP32 to read). Leave blank for read-only sensors.' },
      { num: 3, text: 'Set Acknowledgement Topic (where firmware reports command SUCCESS/FAILED), QoS (1 = At least once recommended), and Heartbeat Timeout (e.g., 120s — device turns Stale/Offline if silent longer).' },
      { num: 4, text: 'Toggle ON "Enable command capabilities" for pumps/actuators. Check "Equipment readiness & physical interlocks verified" ONLY after inspecting physical emergency stops and dry-run protection.' },
    ],
    fields: [
      { field: 'Telemetry Topic *', example: 'devices/PUMP001/telemetry', note: 'Firmware publishes sensor JSON here.' },
      { field: 'Status / LWT Topic', example: 'devices/PUMP001/status', note: 'Online/Offline Last Will message topic.' },
      { field: 'Command Topic', example: 'devices/PUMP001/command', note: 'App publishes START/STOP JSON (non-retained).' },
      { field: 'Acknowledgement Topic', example: 'devices/PUMP001/ack', note: 'Firmware confirms commandId outcome here.' },
      { field: 'Heartbeat Timeout (s)', example: '120', note: 'Marks device Offline/Stale when no live message arrives.' },
    ],
  },
  {
    id: 'wizard-step4',
    category: 'pump',
    icon: 'bi-4-circle',
    badge: 'Pump Wizard · Step 4 of 5',
    route: '/devices/new',
    routeLabel: 'Open Device Wizard',
    image: '/help/08-wizard-step4-mapping.png',
    imageAlt: 'Add Real Device Wizard Step 4 showing Sample JSON Payload box, Dot-Path Field Mapping box, and Next Step button',
    title: '8. Configure Water Pump — Step 4: JSON Field Mapping',
    summary: 'Map any JSON structure — flat or nested — without changing firmware. Supports dot paths like data.tempC and array indexes like sensors[0].v.',
    steps: [
      { num: 1, text: 'Paste a real sample JSON payload from your ESP32 / pump controller on the left.' },
      { num: 2, text: 'On the right, verify each normalized app field points to the matching path in your JSON (e.g., "voltage": "voltage" or nested "temperature": "data.tempC"). Click "Preview Mapping" to verify numeric extraction before saving.' },
      { num: 3, text: 'Click "Next Step" to review everything.' },
    ],
    snippets: [
      {
        title: 'Example: Nested Read-Only Sensor (ROOM02)',
        code: `// Incoming JSON payload from sensor\n{ "id": "ROOM02", "data": { "tempC": 26.4, "rh": 61 } }\n\n// Field Mapping (app field -> JSON dot path)\n{ "deviceId": "id", "temperature": "data.tempC", "humidity": "data.rh" }`,
      },
    ],
  },
  {
    id: 'wizard-step5',
    category: 'pump',
    icon: 'bi-5-circle',
    badge: 'Pump Wizard · Step 5 of 5',
    route: '/devices/new',
    routeLabel: 'Open Device Wizard',
    image: '/help/09-wizard-step5-review.png',
    imageAlt: 'Add Real Device Wizard Step 5 showing final device summary review and Save & Subscribe button',
    title: '9. Configure Water Pump — Step 5: Review & Save',
    summary: 'Double-check site, broker, exact topics, and safety settings. Saving subscribes the live MQTT worker dynamically with no app restart.',
    steps: [
      { num: 1, text: 'Verify Site, Device Code (PUMP001), Broker, TLS status, Topics, and Mapping summary.' },
      { num: 2, text: 'Click "Create Device" / "Save". The device immediately starts in "Waiting for first message" until an actual MQTT payload arrives.' },
    ],
    tip: 'If a pump shows "Waiting for first message" after saving, check that your ESP32 is publishing to the exact case-sensitive Telemetry Topic and includes matching "deviceId": "PUMP001".',
  },
  {
    id: 'pump-control',
    category: 'pump',
    icon: 'bi-droplet-half',
    badge: 'Live Operations',
    route: '/devices/1',
    routeLabel: 'Open Devices',
    image: '/help/10-device-detail-pump.png',
    imageAlt: 'Live Water Pump detail screen showing live sensor cards, Safety-Gated Controls START/STOP/RESET_FAULT, trend chart, and raw JSON diagnostics',
    title: '10. Monitor Telemetry & Control a Water Pump (START / STOP)',
    summary: 'Inspect real sensor readings, send safety-gated commands, verify firmware acknowledgements, and diagnose raw MQTT traffic in one screen.',
    steps: [
      { num: 1, text: 'Live Sensor Cards update automatically via SignalR (pumpStatus, Voltage V, Current A, Pressure bar, Flow L/min, Motor Temp °C, Water Level %).' },
      { num: 2, text: 'Use Safety-Gated Controls (START, STOP, RESET_FAULT). Each click creates a Pending command with a unique UUID, sends a non-retained MQTT message, and waits up to 30s for a matching ACK. The pump badge ONLY flips to ON after verified telemetry or ACK — never just because Publish succeeded.' },
      { num: 3, text: 'Check the Live Sensor Trends chart and Connection Diagnostics / Last Raw JSON box to inspect exact matched topic, freshness seconds, and parse errors.' },
    ],
    snippets: [
      {
        title: '1) Telemetry JSON (Pump -> Broker)',
        code: `{\n  "deviceId": "PUMP001",\n  "pumpStatus": "ON",\n  "voltage": 231.4,\n  "current": 4.2,\n  "pressure": 2.6,\n  "flowRate": 25.4,\n  "motorTemperature": 42.1,\n  "waterLevel": 76,\n  "faultCode": null,\n  "timestamp": "2026-12-30T19:50:00Z"\n}`,
      },
      {
        title: '2) Command JSON (App -> Pump) & 3) ACK JSON (Pump -> App)',
        code: `// Command published on devices/PUMP001/command (non-retained)\n{\n  "deviceId": "PUMP001",\n  "commandId": "721b1248-8e77-4f73-9660-46154bdd9279",\n  "command": "START"\n}\n\n// Firmware ACK expected on devices/PUMP001/ack\n{\n  "deviceId": "PUMP001",\n  "commandId": "721b1248-8e77-4f73-9660-46154bdd9279",\n  "status": "SUCCESS",\n  "pumpStatus": "ON"\n}`,
      },
    ],
  },
  {
    id: 'simulators',
    category: 'ops',
    icon: 'bi-sliders',
    badge: 'Live Testing · No Hardware Needed',
    route: '/simulators',
    routeLabel: 'Open Virtual Bench',
    image: '/help/11-simulators.png',
    imageAlt: 'Persistent React Virtual Device Bench showing Add Device to Bench button, ON/OFF toggle, and interactive sensor range sliders',
    title: '11. Virtual Device Bench (Test Any Device With Sliders)',
    summary: 'Simulate any registered device (pump, sensor, meter, custom) over real MQTT without hardware. Because it runs on the backend, refreshing your browser never stops or resets it.',
    steps: [
      { num: 1, text: 'Click "+ Add Device to Bench" and pick any registered device.' },
      { num: 2, text: 'Use ON / OFF buttons and Start / Stop publishing to control live MQTT traffic.' },
      { num: 3, text: 'Drag smooth sensor sliders (Voltage, Current, Pressure, Flow, Water Level, Temperature) or type exact numbers — enable "Auto-sync sliders" to push updates live to the next MQTT packet.' },
    ],
    tip: 'You can also click "+ Add Field / Slider" to add any custom JSON key (e.g., phLevel, rpm, vibration) right from the UI.',
  },
  {
    id: 'user-form',
    category: 'admin',
    icon: 'bi-person-gear',
    badge: 'Access Control · Inner Form',
    route: '/admin/users',
    routeLabel: 'Open User Master',
    image: '/help/12-user-form.png',
    imageAlt: 'Edit User inner form with markers on read-only Username, Data Scope Override dropdown, Direct Device Grants list, and Save User & Refresh Scope button',
    title: '12. Add / Edit User & Per-User DataScope Override',
    summary: 'Assign roles, sites, brokers, and specific devices — or override a user\'s DataScope (Own / Assigned / All) without changing their role.',
    steps: [
      { num: 1, text: 'Username is permanently locked after creation. Display Name, Email, and Phone remain editable.' },
      { num: 2, text: 'Set "Data Scope Override": choose "Own" (only records they created), "Assigned" (only assigned sites/brokers/devices), or "All" (see everything, including Super Admin records).' },
      { num: 3, text: 'Search and tick specific Direct Device Grants (e.g., PUMP001). Assigned operators cannot see or infer Pump B.' },
      { num: 4, text: 'Click "Save User & Refresh Scope" — active SignalR streams update immediately.' },
    ],
  },
  {
    id: 'role-form',
    category: 'admin',
    icon: 'bi-shield-check',
    badge: 'Access Control · Inner Form',
    route: '/admin/roles',
    routeLabel: 'Open Role Master',
    image: '/help/13-role-matrix-form.png',
    imageAlt: 'Role Edit inner form showing Default Data Scope dropdown, module-by-action Permission Matrix, and Save Role button',
    title: '13. Role Permission Matrix & Default DataScope',
    summary: 'Configure granular module × action permissions and default DataScope for built-in or custom roles.',
    steps: [
      { num: 1, text: 'Choose the role\'s Default Data Scope (Own, Assigned, or All).' },
      { num: 2, text: 'Tick exact permissions in the matrix (View, Create, Edit, Archive, Assign, Connect, Subscribe, Export, Start, Stop, ResetFault, ManageCredentials). Use module select-all checkboxes for quick setup.' },
      { num: 3, text: 'Click "Save Role" to apply changes immediately across every user holding that role.' },
    ],
    tip: 'SUPER_ADMIN invariants are locked for safety. Non-Super-Admins can never grant a permission or wider DataScope than they hold.',
  },
  {
    id: 'settings',
    category: 'admin',
    icon: 'bi-gear',
    badge: 'Super Admin Only',
    route: '/admin/settings',
    routeLabel: 'Open System Settings',
    image: '/help/14-settings.png',
    imageAlt: 'System Settings page showing Edit Runtime Settings, Runtime & Safety Configuration table, and Add Setting button',
    title: '14. Runtime Flags, Hardware Safety & Custom Settings',
    summary: 'Super Admin can edit Read-Only Mode, MQTT Ingestion, Optional Simulators, Real Hardware Commands, Command Timeout, and custom key/value settings live in MongoDB.',
    steps: [
      { num: 1, text: 'Click "Edit Runtime Settings" (Super Admin only) to unlock runtime switches.' },
      { num: 2, text: 'Toggle Read-Only, MQTT Ingestion, Optional Simulators, or Real Hardware Commands. Enabling Real Hardware Commands requires checking an explicit safety confirmation box.' },
      { num: 3, text: 'Scroll to Custom Application Settings and click "+ Add Setting" to store non-secret operational settings (keys containing password/secret/token are automatically blocked).' },
    ],
  },
  {
    id: 'themes',
    category: 'prefs',
    icon: 'bi-palette',
    badge: 'Personalization',
    route: '/appearance',
    routeLabel: 'Open Theme Studio',
    image: '/help/15-appearance-themes.png',
    imageAlt: 'Appearance and Theme Studio showing 10 curated enterprise themes, Custom Theme Editor, and Save My Theme button',
    title: '15. Appearance & Theme Studio (10 Themes + Custom Editor)',
    summary: 'Choose from 10 curated enterprise themes or build your own Light/Dark palette. Saved per-user in MongoDB so every sign-in remembers your exact look.',
    steps: [
      { num: 1, text: 'Click any of the 10 theme cards (Navionix Brand, Navionix Night, Indigo Enterprise, Cobalt SCADA, Ocean Telemetry, Midnight Command, Emerald Utility, Industrial Amber, Royal Violet, Crimson Control) for instant preview.' },
      { num: 2, text: 'Customize Display Mode (Light/Dark), Density (Comfortable/Compact), Accent/Sidebar/Surface/Background hex colors, and Corner Radius.' },
      { num: 3, text: 'Click "Save My Theme" to persist it permanently to your MongoDB user profile across devices.' },
    ],
  },
  {
    id: 'profile',
    category: 'prefs',
    icon: 'bi-person-circle',
    badge: 'My Account',
    route: '/profile',
    routeLabel: 'Open My Profile',
    image: '/help/16-profile.png',
    imageAlt: 'My Profile page showing read-only Username, editable Display Name/Email/Phone, Save Profile Changes button, and Personal Theme card',
    title: '16. My Profile, Password, MFA & Sessions',
    summary: 'Update your Display Name, Email Address, and Phone while keeping your sign-in Username permanently immutable.',
    steps: [
      { num: 1, text: 'Username is read-only and cannot be changed.' },
      { num: 2, text: 'Edit your Display Name, Email Address, or Phone number.' },
      { num: 3, text: 'Click "Save Profile Changes". Duplicate emails are rejected cleanly and updates are logged in AuditLogs.' },
      { num: 4, text: 'Open Theme Studio from the right card, manage TOTP MFA / recovery codes, or revoke old active browser sessions below.' },
    ],
  },
];

export const HelpGuidePage: React.FC = () => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GuideCategory>('all');
  const [zoomImg, setZoomImg] = useState<{ src: string; alt: string; title: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GUIDE_SECTIONS.filter((s) => {
      if (category !== 'all' && s.category !== category) return false;
      if (!q) return true;
      const haystack = [
        s.title,
        s.summary,
        s.badge,
        ...s.steps.map((st) => st.text),
        ...(s.fields ?? []).map((f) => `${f.field} ${f.example} ${f.note}`),
        ...(s.snippets ?? []).map((sn) => `${sn.title} ${sn.code}`),
        s.tip ?? '',
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [query, category]);

  const copySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // clipboard denied
    }
  };

  return (
    <div>
      <PageHeader
        title="Help & Complete Visual User Guide"
        subtitle="End-to-end manual covering every inner form — Site setup, Dynamic Device Types, MQTT Broker, all 5 steps of the Pump Wizard, JSON examples, Access Control, Themes & Profile."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Help & Guide' }]}
      />

      {/* Complete Water Pump Setup Roadmap */}
      <div className="panel mb-3">
        <div className="panel-body py-3">
          <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
            <span className="small fw-semibold text-uppercase text-muted" style={{ letterSpacing: '0.06em' }}>
              <i className="bi bi-signpost-split me-1" /> Complete Water Pump (PUMP001) Setup Order
            </span>
            <span className="badge text-bg-light border small">Click any step to jump straight to its form guide</span>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-2">
            {PUMP_QUICK_FLOW.map((item, idx) => (
              <React.Fragment key={item.target}>
                <a
                  href={`#${item.target}`}
                  className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-2"
                  style={{ borderRadius: 999 }}
                >
                  <span
                    className="badge rounded-pill"
                    style={{ background: 'var(--iot-accent)', color: '#fff', minWidth: 20 }}
                  >
                    {item.num}
                  </span>
                  <span>{item.label}</span>
                </a>
                {idx < PUMP_QUICK_FLOW.length - 1 && (
                  <i className="bi bi-arrow-right text-muted d-none d-md-inline small" />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* Category Tabs + Search */}
      <div className="panel mb-4">
        <div className="panel-body py-3">
          <div className="row g-3 align-items-center">
            <div className="col-lg-4">
              <div className="input-group input-group-sm">
                <span className="input-group-text"><i className="bi bi-search" /></span>
                <input
                  className="form-control"
                  placeholder="Search forms, fields, topics, JSON..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button type="button" className="btn btn-outline-secondary" onClick={() => setQuery('')} aria-label="Clear search">
                    <i className="bi bi-x" />
                  </button>
                )}
              </div>
            </div>
            <div className="col-lg-8 d-flex flex-wrap gap-1">
              {CATEGORIES.map((c) => {
                const active = category === c.key;
                const count = c.key === 'all' ? GUIDE_SECTIONS.length : GUIDE_SECTIONS.filter((s) => s.category === c.key).length;
                return (
                  <button
                    key={c.key}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-accent' : 'btn-outline-secondary'}`}
                    onClick={() => setCategory(c.key)}
                  >
                    <i className={`bi ${c.icon} me-1`} />
                    {c.label} <span className="opacity-75">({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Guide Cards */}
      {filtered.length === 0 ? (
        <div className="panel">
          <div className="panel-body text-center text-muted py-5">
            No guide section matched &ldquo;{query}&rdquo;. Try searching for <strong>pump</strong>, <strong>site</strong>, <strong>GPS</strong>, <strong>topic</strong>, <strong>mapping</strong>, or <strong>DataScope</strong>.
          </div>
        </div>
      ) : (
        <div className="d-flex flex-column gap-4">
          {filtered.map((section) => (
            <section key={section.id} id={section.id} className="panel" style={{ scrollMarginTop: 72 }}>
              <div className="panel-header flex-wrap gap-2">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                  <span className="badge" style={{ background: 'var(--iot-accent-soft)', color: 'var(--iot-accent)' }}>
                    {section.badge}
                  </span>
                  <h2 className="h6 fw-bold mb-0">
                    <i className={`bi ${section.icon} me-1`} />
                    {section.title}
                  </h2>
                </div>
                <Link to={section.route} className="btn btn-sm btn-accent">
                  {section.routeLabel} <i className="bi bi-arrow-right ms-1" />
                </Link>
              </div>

              <div className="panel-body">
                <p className="text-muted mb-3">{section.summary}</p>
                <div className="row g-3 align-items-start">
                  {/* Annotated Screenshot */}
                  <div className="col-lg-7">
                    <button
                      type="button"
                      className="btn p-0 d-block w-100 border rounded-3 overflow-hidden position-relative text-start"
                      onClick={() => setZoomImg({ src: section.image, alt: section.imageAlt, title: section.title })}
                      style={{ cursor: 'zoom-in', background: 'var(--iot-surface-subtle)', lineHeight: 0 }}
                      aria-label={`Zoom screenshot for ${section.title}`}
                    >
                      <img src={section.image} alt={section.imageAlt} className="img-fluid w-100 d-block" loading="lazy" />
                      <span
                        className="badge position-absolute"
                        style={{
                          top: 'auto',
                          bottom: 10,
                          right: 10,
                          width: 'auto',
                          height: 'auto',
                          lineHeight: 1.2,
                          background: 'rgba(15, 23, 42, 0.85)',
                          color: '#fff',
                          padding: '0.4rem 0.65rem',
                        }}
                      >
                        <i className="bi bi-zoom-in me-1" /> Click to zoom
                      </span>
                    </button>
                  </div>

                  {/* Matching Numbered Steps */}
                  <div className="col-lg-5">
                    <div className="small fw-semibold text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em' }}>
                      Follow the numbered markers
                    </div>
                    <ol className="list-unstyled d-flex flex-column gap-2 mb-3">
                      {section.steps.map((st) => (
                        <li
                          key={st.num}
                          className="d-flex gap-2 align-items-start p-2 rounded-3 border"
                          style={{ background: 'var(--iot-surface-subtle)' }}
                        >
                          <span
                            className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold flex-shrink-0"
                            style={{
                              width: 24,
                              height: 24,
                              fontSize: '0.78rem',
                              background: '#e11d48',
                              color: '#fff',
                              marginTop: 1,
                            }}
                          >
                            {st.num}
                          </span>
                          <span className="small">{st.text}</span>
                        </li>
                      ))}
                    </ol>
                    {section.tip && (
                      <div className="alert alert-info py-2 px-3 small mb-0">
                        <i className="bi bi-lightbulb me-1" />
                        <strong>Tip: </strong>{section.tip}
                      </div>
                    )}
                  </div>
                </div>

                {/* Inner Form Field Reference Table */}
                {section.fields && section.fields.length > 0 && (
                  <div className="mt-4">
                    <div className="small fw-semibold text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em' }}>
                      <i className="bi bi-table me-1" /> Form Field Reference
                    </div>
                    <div className="table-responsive border rounded-3">
                      <table className="table table-iot table-sm mb-0">
                        <thead>
                          <tr>
                            <th style={{ width: '24%' }}>Field</th>
                            <th style={{ width: '32%' }}>Example Value</th>
                            <th>What It Does</th>
                          </tr>
                        </thead>
                        <tbody>
                          {section.fields.map((f) => (
                            <tr key={f.field}>
                              <td className="fw-semibold">{f.field}</td>
                              <td><code className="mono">{f.example}</code></td>
                              <td className="text-muted small">{f.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Copyable MQTT / JSON Snippets */}
                {section.snippets && section.snippets.length > 0 && (
                  <div className="mt-3 d-flex flex-column gap-2">
                    {section.snippets.map((sn, i) => {
                      const k = `${section.id}-${i}`;
                      return (
                        <div key={k} className="rounded-3 overflow-hidden border">
                          <div
                            className="d-flex justify-content-between align-items-center px-3 py-2 small border-bottom"
                            style={{ background: 'var(--iot-surface-subtle)' }}
                          >
                            <span className="fw-semibold"><i className="bi bi-braces me-1" />{sn.title}</span>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary py-0 px-2"
                              onClick={() => copySnippet(k, sn.code)}
                            >
                              <i className={`bi ${copiedKey === k ? 'bi-check2 text-success' : 'bi-clipboard'} me-1`} />
                              {copiedKey === k ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <pre
                            className="m-0 p-3 small mono"
                            style={{ background: '#0f1713', color: '#d7f3dc', overflowX: 'auto' }}
                          >
                            {sn.code}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Troubleshooting */}
      <div className="panel mt-4">
        <div className="panel-header">
          <span className="fw-semibold">
            <i className="bi bi-wrench-adjustable me-2" />
            Troubleshooting &amp; Safety Reminders
          </span>
        </div>
        <div className="panel-body">
          <div className="row g-3 small">
            <div className="col-md-4">
              <div className="p-3 border rounded-3 h-100" style={{ background: 'var(--iot-surface-subtle)' }}>
                <div className="fw-semibold mb-1"><i className="bi bi-moon-stars text-warning me-1" /> 502 Bad Gateway / Cold Start</div>
                <div className="text-muted">Render Free tier sleeps after 15 minutes idle. The first visit wakes the container (30–60s) and may briefly show 502 before recovering automatically.</div>
              </div>
            </div>
            <div className="col-md-4">
              <div className="p-3 border rounded-3 h-100" style={{ background: 'var(--iot-surface-subtle)' }}>
                <div className="fw-semibold mb-1"><i className="bi bi-hourglass-split text-primary me-1" /> Pump stuck on &ldquo;Waiting&rdquo;?</div>
                <div className="text-muted">Check that your broker is Connected, the topic matches case-sensitively, and incoming JSON has matching <code>deviceId</code> (e.g., <code>PUMP001</code>).</div>
              </div>
            </div>
            <div className="col-md-4">
              <div className="p-3 border rounded-3 h-100" style={{ background: 'var(--iot-surface-subtle)' }}>
                <div className="fw-semibold mb-1"><i className="bi bi-shield-exclamation text-danger me-1" /> START / STOP Button Disabled?</div>
                <div className="text-muted">Real commands require: private TLS + ACL verified broker, equipment readiness checked, user permission, and Super Admin enabling Real Hardware Commands in Settings.</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Zoom Lightbox */}
      {zoomImg && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
          style={{ background: 'rgba(10, 18, 14, 0.88)', zIndex: 2000 }}
          onClick={() => setZoomImg(null)}
          role="dialog"
          aria-modal="true"
          aria-label={zoomImg.title}
        >
          <div className="rounded-3 shadow-lg p-2" style={{ maxWidth: '96vw', maxHeight: '94vh', overflow: 'auto', background: 'var(--iot-surface)' }} onClick={(e) => e.stopPropagation()}>
            <div className="d-flex justify-content-between align-items-center px-2 py-1 mb-2 border-bottom">
              <strong className="small">{zoomImg.title}</strong>
              <button type="button" className="btn-close btn-sm" onClick={() => setZoomImg(null)} aria-label="Close zoom" />
            </div>
            <img src={zoomImg.src} alt={zoomImg.alt} style={{ maxWidth: '92vw', height: 'auto', display: 'block' }} />
          </div>
        </div>
      )}
    </div>
  );
};
