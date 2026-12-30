import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

type Lang = 'en' | 'gu';

interface GuideStep {
  num: number;
  en: string;
  gu: string;
}

interface GuideSection {
  id: string;
  icon: string;
  badge: string;
  route: string;
  routeLabel: string;
  image: string;
  imageAlt: string;
  titleEn: string;
  titleGu: string;
  summaryEn: string;
  summaryGu: string;
  steps: GuideStep[];
  tipEn?: string;
  tipGu?: string;
}

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'dashboard',
    icon: 'bi-speedometer2',
    badge: 'Overview',
    route: '/',
    routeLabel: 'Open Dashboard',
    image: '/help/01-dashboard.png',
    imageAlt: 'Annotated Operations Dashboard screenshot showing KPI cards, safety badge, and sidebar navigation',
    titleEn: '1. Dashboard & Navigation Overview',
    titleGu: '1. Dashboard ane Main Menu (Shuruat)',
    summaryEn: 'Monitor real broker connections, online/offline devices, running pumps, faults, alerts, and 24-hour message traffic — with zero fake readings.',
    summaryGu: 'Ahiya real broker connection, online/offline devices, running pumps, faults ane message traffic live dekhay che (koi fake data nathi).',
    steps: [
      {
        num: 1,
        en: 'Use the left Sidebar to switch between Dashboard, Devices, Broker Master, MQTT Explorer, Reports, Simulation Lab, and Administration.',
        gu: 'Left side menu mathi Dashboard, Devices, Broker Master, MQTT Explorer, Reports, Simulation Lab ane Admin screens open karo.',
      },
      {
        num: 2,
        en: 'Check the top Safety Status pill: "Actuation Safe (Disabled)" means physical relay commands cannot fire accidentally.',
        gu: 'Upar Safety Status pill check karo: "Actuation Safe (Disabled)" etle real hardware par accidentally command nahi jay.',
      },
      {
        num: 3,
        en: 'Review live KPI cards (Brokers, Online/Offline/Unknown Devices, Running Pumps, Faults, Messages) filtered by Site if needed.',
        gu: 'KPI cards ma live count jovo (Online, Offline, Stale, Unknown). Site filter thi ek j site no data joi sako.',
      },
      {
        num: 4,
        en: 'Click "Help & Guide" in the sidebar anytime to reopen this visual manual.',
        gu: 'Gyaray madad joie tyare left menu ma "Help & Guide" par click kari ne aa guide fari kholi sako.',
      },
    ],
    tipEn: 'If a device shows "WaitingForFirstMessage", it is saved correctly and simply waiting for real MQTT data from the broker or Virtual Bench.',
    tipGu: 'Jo device "WaitingForFirstMessage" batave to samajvu ke device save thai gayu che, have real MQTT packet athva Simulation Lab mathi data avvani rah jove che.',
  },
  {
    id: 'sites-types',
    icon: 'bi-geo-alt',
    badge: 'Setup Step 1',
    route: '/admin/sites',
    routeLabel: 'Open Sites & Types',
    image: '/help/02-sites-types.png',
    imageAlt: 'Annotated Sites and Dynamic Device Types screen with arrows on coordinates, delete/edit buttons, and New Device Type button',
    titleEn: '2. Create Sites (with GPS) & Dynamic Device Types',
    titleGu: '2. Site (Lat/Lng) ane Dynamic Device Types banavo',
    summaryEn: 'Start by creating a Site (with optional Latitude/Longitude) and adding any custom Device Type (Sensor, Meter, Relay, Pump, etc.) dynamically without code changes.',
    summaryGu: 'Pehla Site (Lat/Lng GPS sathe) banavo ane joie tevo custom Device Type (Sensor, Motor, Meter, Relay, etc.) code change vagar dynamic add karo.',
    steps: [
      {
        num: 1,
        en: 'Enter Site Code, Name, Location, and optional Latitude / Longitude. Click the GPS button to auto-fill your current location.',
        gu: 'Site Code, Name, Location ane Lat/Lng nakho. GPS icon click kari ne current location auto-fill pan kari sako.',
      },
      {
        num: 2,
        en: 'Click Edit to update a site or Delete to safely remove an empty site (sites with active devices/brokers are protected).',
        gu: 'Site edit karva "Edit" click karo. Khali site delete karva "Delete" click karo (active devices hoy to safely block thase).',
      },
      {
        num: 3,
        en: 'Click "+ New Type" to add any dynamic device category with default units, commands (START/STOP), and JSON field mappings.',
        gu: '"+ New Type" click kari ne potano navo device type, default units (V, A, °C), commands ane JSON mapping add karo.',
      },
      {
        num: 4,
        en: 'Saved types immediately appear in the Add Device wizard dropdown.',
        gu: 'Save karta j e navo Device Type sidho Add Device wizard na dropdown ma avi jase.',
      },
    ],
    tipEn: 'When Latitude and Longitude are saved, a direct Google Maps link appears right on the Site card.',
    tipGu: 'Latitude ane Longitude save karo etle Site card par sidhi Google Maps link dekhay che.',
  },
  {
    id: 'brokers',
    icon: 'bi-diagram-3',
    badge: 'Setup Step 2',
    route: '/brokers',
    routeLabel: 'Open Broker Master',
    image: '/help/03-brokers.png',
    imageAlt: 'Annotated Broker Master screen showing Add Real Broker, Test Connection, and Connect/Disconnect controls',
    titleEn: '3. Connect a Real MQTT Broker',
    titleGu: '3. Real MQTT Broker connect karo',
    summaryEn: 'Add your TLS-secured MQTT broker (private Mosquitto, HiveMQ, EMQX, etc.), test connectivity with a temporary client ID, and connect live without restarting.',
    summaryGu: 'Tamaro TLS MQTT broker (EMQX, Mosquitto, HiveMQ, etc.) add karo, pehla Test Connection karo, ane pachi restart vagar live connect karo.',
    steps: [
      {
        num: 1,
        en: 'Click "+ Add Real Broker" and fill Host, Port (usually 8883 for TLS), Protocol (V311 / V500), Transport (TCP / WebSocket), Username & Password.',
        gu: '"+ Add Real Broker" click kari ne Host, Port (TLS mate 8883), Protocol (V311/V500), Transport ane Username/Password nakho.',
      },
      {
        num: 2,
        en: 'Click "Test Connection" to verify DNS, TCP, TLS certificate, and login errors without dropping your live monitoring client.',
        gu: '"Test Connection" dabavo — aana thi live monitoring bandh karya vagar DNS/TLS/Login check thai jase.',
      },
      {
        num: 3,
        en: 'Click "Connect" (or "Disconnect" / "Reconnect") to start or stop real-time outbound MQTT monitoring.',
        gu: '"Connect" button dabavi ne real-time MQTT data receive karvanu chalu karo.',
      },
      {
        num: 4,
        en: 'Watch the Status badge turn "Connected" and check active subscribed topics and device count.',
        gu: 'Status badge "Connected" thay etle broker ready che! Active topics ane device count ahiya dekhase.',
      },
    ],
    tipEn: 'Never expose plaintext port 1883 to the public internet. Broker passwords are encrypted using Security__CredentialEncryptionKey and never shown again.',
    tipGu: 'Public internet par port 1883 open na rakho (TLS 8883 use karo). Password encrypted store thay che ane kyarey screen par pacho dekhay nahi.',
  },
  {
    id: 'devices',
    icon: 'bi-hdd-network',
    badge: 'Setup Step 3',
    route: '/devices',
    routeLabel: 'Open Devices',
    image: '/help/04-devices-wizard.png',
    imageAlt: 'Annotated Devices page showing Add Real Device button, device rows, and live availability badges',
    titleEn: '4. Register Devices (Guided Wizard)',
    titleGu: '4. Navu Device add karo (Guided Wizard)',
    summaryEn: 'Use the 5-step wizard to register real hardware (ESP32, PLC, Pump, Sensor) or bench test devices, pick a broker, configure topics, and map nested JSON fields.',
    summaryGu: '5-step wizard thi koi pan real device (ESP32, Pump, Sensor) register karo, broker select karo, topics set karo ane JSON fields map karo.',
    steps: [
      {
        num: 1,
        en: 'Click "+ Add Real Device" to open the guided onboarding wizard.',
        gu: '"+ Add Real Device" button click kari ne 5-step wizard open karo.',
      },
      {
        num: 2,
        en: 'Step 1–2: Choose Site, Device Type (or quick-create one), Device Code (e.g. PUMP001), and select your connected Broker.',
        gu: 'Step 1–2: Site, Device Type, Device Code (jem ke PUMP001) ane connected Broker select karo.',
      },
      {
        num: 3,
        en: 'Step 3–4: Confirm concrete topics (telemetry, status, command, ack), paste a sample JSON payload, and map fields like data.tempC → temperature.',
        gu: 'Step 3–4: Topics confirm karo (telemetry/status/command/ack), sample JSON paste karo ane field mapping preview karo.',
      },
      {
        num: 4,
        en: 'Save and click any Device row / link in the table to open live charts, raw JSON, command buttons, and diagnostics.',
        gu: 'Save pachi table ma device par click karo — live charts, raw JSON, commands ane diagnostics khuli jase.',
      },
    ],
    tipEn: 'A saved device starts as "Waiting for first message" until an actual MQTT payload arrives on its telemetry topic.',
    tipGu: 'Device save thay pachi jya sudhi real MQTT packet na ave tya sudhi e "Waiting for first message" batavse (fake Online nahi batave).',
  },
  {
    id: 'simulators',
    icon: 'bi-sliders',
    badge: 'Live Testing',
    route: '/simulators',
    routeLabel: 'Open Simulation Lab',
    image: '/help/05-simulators.png',
    imageAlt: 'Annotated React Simulation Lab Virtual Bench showing Add Device to Bench, Start, telemetry fields, and Save buttons',
    titleEn: '5. Virtual Device Bench (React Simulator)',
    titleGu: '5. Simulation Lab (Koi pan Device mate Virtual Test)',
    summaryEn: 'Test any registered device without physical hardware! This persistent React page runs on the backend via MQTT, so refreshing your browser never stops or resets it.',
    summaryGu: 'Physical ESP32 vagar koi pan device test karo! Aa backend + React ma chale che, etle page refresh karo to pan bandh k reset nahi thay.',
    steps: [
      {
        num: 1,
        en: 'Click "+ Add Device to Bench", pick any registered device (pump, sensor, meter, custom), and add it to the simulator list.',
        gu: '"+ Add Device to Bench" click kari ne koy pan registered device select karo ane bench par add karo.',
      },
      {
        num: 2,
        en: 'Click "Start" on the selected virtual device to begin publishing real MQTT packets to the broker at your chosen interval.',
        gu: 'Selected device par "Start" click karo etle broker par real MQTT telemetry packets javanu chalu thai jase.',
      },
      {
        num: 3,
        en: 'Edit any JSON sensor field (voltage, temperature, humidity, status, fault) in the form editor and click "Save" to apply live.',
        gu: 'Sensor values (voltage, temperature, pumpStatus, fault) change kari ne "Save" click karo — next packet ma navi value jase.',
      },
      {
        num: 4,
        en: 'Use Scenario (Normal / Fault / Malformed JSON) and ACK Mode (Auto Success / Fail / Timeout) to test alerts and command handling.',
        gu: 'Scenario (Normal / Fault / Malformed) ane ACK Mode (Success / Fail / Timeout) badli ne alerts ane commands test karo.',
      },
    ],
    tipEn: 'Because it communicates through the real MQTT broker, both Dashboard and Device Details update live just like a physical ESP32.',
    tipGu: 'Aa actual MQTT broker through j data mokle che, etle Dashboard ane Device Details bilkul real ESP32 ni jem j update thay che.',
  },
  {
    id: 'roles',
    icon: 'bi-shield-lock',
    badge: 'Access Control',
    route: '/admin/roles',
    routeLabel: 'Open Role Master',
    image: '/help/06-roles-datascope.png',
    imageAlt: 'Annotated Role Master page showing Scope badge, New Custom Role, Default Data Scope dropdown, Permission Matrix, and Save Role',
    titleEn: '6. Role Master & DataScope (Own / Assigned / All)',
    titleGu: '6. Role Master & DataScope (Own / Assigned / All)',
    summaryEn: 'Control BOTH what actions a role can perform (permission matrix) AND which records it can see (DataScope: Own, Assigned, or All).',
    summaryGu: 'Role su kari sake (permissions matrix) ane ketlo data joi sake (DataScope: Own / Assigned / All) — banne ahiya thi set thay che.',
    steps: [
      {
        num: 1,
        en: 'Click "New Custom Role" (or click "Matrix" on an existing role like Admin, Operator, Technician, or Viewer).',
        gu: '"New Custom Role" click karo, athva existing role (Admin, Operator, Viewer) par "Matrix" click karo.',
      },
      {
        num: 2,
        en: 'Check each role\'s "Scope:" badge in the list (All = blue, Assigned = cyan, Own = yellow).',
        gu: 'List ma har role na "Scope:" badge thi tarat khabar pade ke e role ketlo data joy sake che.',
      },
      {
        num: 3,
        en: 'Choose Default Data Scope: "Own" (created by user), "Assigned" (assigned sites/devices), or "All" (everything including Super Admin\'s records).',
        gu: '"Default Data Scope" select karo: Own = fakt potana banavela · Assigned = assign karela sites/devices · All = badho data (Super Admin e nakhela pan!).',
      },
      {
        num: 4,
        en: 'Tick the exact module × action permissions you want, then click "Save Role". Active user sessions update immediately.',
        gu: 'Module permissions tick kari ne "Save Role" click karo. Live user sessions turant update thai jase.',
      },
    ],
    tipEn: 'SUPER_ADMIN invariants stay locked and protected. Non-Super-Admins can never grant permissions or a wider DataScope than their own.',
    tipGu: 'SUPER_ADMIN role protected che. Normal Admin potana thi vadhare permission k moto DataScope (jem ke All) koi ne api sakto nathi.',
  },
  {
    id: 'users',
    icon: 'bi-people',
    badge: 'Access Control',
    route: '/admin/users',
    routeLabel: 'Open User Master',
    image: '/help/07-users-scope.png',
    imageAlt: 'Annotated User Master page showing Add User, Scope button, Data Scope Override dropdown, Direct Device Grants, and Save Assignments',
    titleEn: '7. User Master & Per-User DataScope Override',
    titleGu: '7. User Master & DataScope Override (Admin ne badhu dekhay)',
    summaryEn: 'Add users, assign roles/sites/devices, issue one-time 24h password reset links, and override an individual user\'s DataScope without changing their role.',
    summaryGu: 'Nava users add karo, reset link aapo, ane role badlya vagar ek specific Admin user ne "All" DataScope override aapi sako.',
    steps: [
      {
        num: 1,
        en: 'Click "Add User" to create an account (leave Initial Password blank to force a secure one-time reset link).',
        gu: '"Add User" click kari ne navo account banavo. Password blank rakhi ne "Reset Link" pan aapi sako.',
      },
      {
        num: 2,
        en: 'On any existing user row, click "Scope" to manage their roles, sites, brokers, devices, and DataScope override.',
        gu: 'Koyi pan user row par "Scope" button click kari ne eni roles, sites, devices ane DataScope override edit karo.',
      },
      {
        num: 3,
        en: 'Set "Data Scope Override" to "All" if you want a specific Admin to view everything Super Admin created — without promoting them to Super Admin!',
        gu: '"Data Scope Override" ma "All" select karo etle e Admin ne Super Admin e nakhela badha devices/brokers/sites dekhay (pan System Settings edit Super Admin pase j rahe).',
      },
      {
        num: 4,
        en: 'Or keep "Assigned" and tick specific Sites / Direct Device Grants (with search), then click "Save Assignments".',
        gu: 'Jo limited access apvo hoy to "Assigned" rakho, search kari ne specific devices tick karo ane "Save Assignments" dabavo.',
      },
    ],
    tipEn: 'Revoking a user, disabling them, or narrowing their Scope disconnects their live SignalR feed immediately.',
    tipGu: 'User disable karo athva scope ochho karo etle tenu live SignalR connection turant bandh thai jay che.',
  },
  {
    id: 'settings',
    icon: 'bi-gear',
    badge: 'Super Admin Only',
    route: '/admin/settings',
    routeLabel: 'Open System Settings',
    image: '/help/08-settings-safety.png',
    imageAlt: 'Annotated System Settings page showing Edit Runtime Settings, Real Hardware Commands safety flag, and Add Custom Setting button',
    titleEn: '8. Runtime, Safety Flags & Custom Settings',
    titleGu: '8. System Settings & Safety Flags (Super Admin)',
    summaryEn: 'Super Admin can edit Read-Only Mode, MQTT Ingestion, Simulators, Real Hardware Commands, Command Timeout, and add custom app settings live in MongoDB.',
    summaryGu: 'Super Admin ahiya thi Read-Only Mode, MQTT Ingestion, Simulators, Real Hardware Commands ane custom settings MongoDB ma live edit/add kari sake che.',
    steps: [
      {
        num: 1,
        en: 'Click "Edit Runtime Settings" (visible and allowed only for Super Admin) to unlock runtime switches.',
        gu: '"Edit Runtime Settings" click karo (aa fakt Super Admin mate j enabled che).',
      },
      {
        num: 2,
        en: 'Toggle Read-Only, MQTT Ingestion, Optional Simulators, or Real Hardware Commands. Arming real hardware commands requires checking the explicit safety confirmation box.',
        gu: 'Read-Only, MQTT Ingestion, Simulators k Real Commands toggle karo. Real Commands chalu karva safety confirmation tick karvu farjiyat che.',
      },
      {
        num: 3,
        en: 'Scroll to "Custom Application Settings" and click "+ Add Setting" to store your own key/value settings (secret/password keys are blocked automatically).',
        gu: 'Niche "Custom Application Settings" ma "+ Add Setting" click kari ne tamara potana settings add/edit/delete karo (password/secret keys block thase).',
      },
    ],
    tipEn: 'Keep Real Hardware Commands disabled until you have a private authenticated TLS broker, verified topic ACLs, and hardware emergency stops tested.',
    tipGu: 'Jya sudhi private TLS broker, ACLs ane physical emergency stop verify na thay tya sudhi Real Hardware Commands disabled j rakhjo.',
  },
  {
    id: 'console-reports',
    icon: 'bi-terminal',
    badge: 'Diagnostics',
    route: '/console',
    routeLabel: 'Open MQTT Explorer',
    image: '/help/09-console-reports.png',
    imageAlt: 'Annotated MQTT Explorer screen showing broker selector, subscribe filter, and test publish panel',
    titleEn: '9. MQTT Explorer, Reports & Alerts',
    titleGu: '9. MQTT Explorer, Reports & Alerts',
    summaryEn: 'Inspect live MQTT traffic with topic filters (+/#), run isolated test publishes, and export telemetry or message history as JSON or CSV from Reports.',
    summaryGu: 'Live MQTT messages (+/# filters sathe) jovo, safe test topic par publish karo, ane Reports mathi JSON/CSV download karo.',
    steps: [
      {
        num: 1,
        en: 'Pick a connected broker in MQTT Explorer, enter a topic filter (like sim/# or devices/+/telemetry), and click "Subscribe".',
        gu: 'MQTT Explorer ma broker select karo, filter (jem ke sim/#) lakho ane "Subscribe" click karo.',
      },
      {
        num: 2,
        en: 'Use "Test Publish" only on isolated test/ or sim/ topics — real command topics are blocked here for hardware safety.',
        gu: '"Test Publish" fakt test/ k sim/ topics par j chale che — safety mate real command topic block hoy che.',
      },
      {
        num: 3,
        en: 'Go to Reports & Alerts to browse Alerts, Telemetry History, and MQTT Messages with UTC date filters and spreadsheet-safe CSV / JSON exports.',
        gu: 'Reports & Alerts page par Alerts, Telemetry History ane Messages UTC date filter sathe jovo ane CSV / JSON download karo.',
      },
    ],
    tipEn: 'Clicking "Clear Display" in MQTT Explorer only clears your screen — it never deletes stored MongoDB history.',
    tipGu: '"Clear Display" fakt screen saaf kare che — MongoDB mathi ek pan record delete nathi thato.',
  },
];

const QUICK_FLOW = [
  { num: 1, target: 'sites-types', en: 'Site & Type', gu: 'Site & Type' },
  { num: 2, target: 'brokers', en: 'MQTT Broker', gu: 'MQTT Broker' },
  { num: 3, target: 'devices', en: 'Add Device', gu: 'Device Add' },
  { num: 4, target: 'simulators', en: 'Live / Test', gu: 'Live / Test' },
  { num: 5, target: 'roles', en: 'Role & Scope', gu: 'Role & Scope' },
  { num: 6, target: 'users', en: 'Assign Users', gu: 'Assign Users' },
];

export const HelpGuidePage: React.FC = () => {
  const [lang, setLang] = useState<Lang>('gu');
  const [query, setQuery] = useState('');
  const [zoomImg, setZoomImg] = useState<{ src: string; alt: string; title: string } | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return GUIDE_SECTIONS;
    return GUIDE_SECTIONS.filter((s) =>
      `${s.titleEn} ${s.titleGu} ${s.summaryEn} ${s.summaryGu} ${s.steps.map((st) => `${st.en} ${st.gu}`).join(' ')}`
        .toLowerCase()
        .includes(q),
    );
  }, [query]);

  return (
    <div>
      {/* Header & Language Switch */}
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-1">
            <i className="bi bi-journal-bookmark text-teal me-2" style={{ color: 'var(--iot-accent)' }} />
            {lang === 'gu' ? 'Help & Visual User Guide (Screens + Arrows sathe)' : 'Help & Visual User Guide'}
          </h1>
          <div className="small text-muted">
            {lang === 'gu'
              ? 'Kya button click karva thi su thay, step-by-step screenshots ane arrow sathe. Zoom karva koi pan screenshot par click karo!'
              : 'Step-by-step visual manual with annotated screenshots and arrows pointing to exact controls. Tap any image to zoom.'}
          </div>
        </div>
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <div className="btn-group btn-group-sm" role="group" aria-label="Guide language">
            <button
              type="button"
              className={`btn ${lang === 'gu' ? 'btn-accent' : 'btn-outline-secondary'}`}
              onClick={() => setLang('gu')}
            >
              ગુજ + EN (Easy)
            </button>
            <button
              type="button"
              className={`btn ${lang === 'en' ? 'btn-accent' : 'btn-outline-secondary'}`}
              onClick={() => setLang('en')}
            >
              English
            </button>
          </div>
        </div>
      </div>

      {/* Quick Start Flow Strip */}
      <div className="panel mb-3">
        <div className="panel-body py-3">
          <div className="small fw-semibold text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em' }}>
            {lang === 'gu' ? 'Quick Start Setup Order (Aa kram ma chalu karo)' : 'Quick Start Setup Order'}
          </div>
          <div className="d-flex flex-wrap align-items-center gap-2">
            {QUICK_FLOW.map((item, idx) => (
              <React.Fragment key={item.target}>
                <a
                  href={`#${item.target}`}
                  className="btn btn-sm btn-outline-dark d-inline-flex align-items-center gap-2"
                  style={{ borderRadius: 999 }}
                >
                  <span
                    className="badge rounded-pill"
                    style={{ background: 'var(--iot-accent)', color: '#fff' }}
                  >
                    {item.num}
                  </span>
                  <span>{lang === 'gu' ? item.gu : item.en}</span>
                </a>
                {idx < QUICK_FLOW.length - 1 && (
                  <i className="bi bi-arrow-right text-muted d-none d-sm-inline" />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* Search + Section Jump Pills */}
      <div className="panel mb-3">
        <div className="panel-body py-2">
          <div className="row g-2 align-items-center">
            <div className="col-md-4">
              <div className="input-group input-group-sm">
                <span className="input-group-text bg-white"><i className="bi bi-search" /></span>
                <input
                  className="form-control"
                  placeholder={lang === 'gu' ? 'Search guide (e.g. DataScope, MQTT, pump)...' : 'Search guide (e.g. DataScope, MQTT, pump)...'}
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
            <div className="col-md-8 d-flex flex-wrap gap-1">
              {GUIDE_SECTIONS.map((s) => (
                <a key={s.id} href={`#${s.id}`} className="badge text-bg-light border text-decoration-none text-dark py-2 px-2">
                  <i className={`bi ${s.icon} me-1`} />
                  {s.id === 'sites-types' ? 'Sites & Types'
                    : s.id === 'console-reports' ? 'Explorer & Reports'
                    : s.id.charAt(0).toUpperCase() + s.id.slice(1)}
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Guide Cards */}
      {filtered.length === 0 ? (
        <div className="panel">
          <div className="panel-body text-center text-muted py-5">
            No guide section matched &ldquo;{query}&rdquo;. Try searching for <strong>broker</strong>, <strong>device</strong>, <strong>DataScope</strong>, or <strong>simulator</strong>.
          </div>
        </div>
      ) : (
        <div className="d-flex flex-column gap-4">
          {filtered.map((section) => (
            <section key={section.id} id={section.id} className="panel" style={{ scrollMarginTop: 72 }}>
              <div className="panel-header flex-wrap gap-2">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                  <span className="badge" style={{ background: 'var(--iot-accent-soft)', color: 'var(--iot-accent-dark)' }}>
                    {section.badge}
                  </span>
                  <h2 className="h6 fw-bold mb-0">
                    <i className={`bi ${section.icon} me-1`} />
                    {lang === 'gu' ? section.titleGu : section.titleEn}
                  </h2>
                </div>
                <Link to={section.route} className="btn btn-sm btn-accent">
                  {section.routeLabel} <i className="bi bi-arrow-right ms-1" />
                </Link>
              </div>
              <div className="panel-body">
                <p className="text-muted mb-3">{lang === 'gu' ? section.summaryGu : section.summaryEn}</p>
                <div className="row g-3 align-items-start">
                  {/* Annotated Screenshot */}
                  <div className="col-lg-7">
                    <button
                      type="button"
                      className="btn p-0 w-100 border rounded overflow-hidden bg-light position-relative text-start"
                      onClick={() =>
                        setZoomImg({
                          src: section.image,
                          alt: section.imageAlt,
                          title: lang === 'gu' ? section.titleGu : section.titleEn,
                        })
                      }
                      style={{ cursor: 'zoom-in' }}
                      aria-label={`Zoom screenshot for ${section.titleEn}`}
                    >
                      <img
                        src={section.image}
                        alt={section.imageAlt}
                        className="img-fluid w-100 d-block"
                        loading="lazy"
                      />
                      <span
                        className="badge position-absolute bottom-0 end-0 m-2"
                        style={{ background: 'rgba(15, 23, 42, 0.8)', color: '#fff' }}
                      >
                        <i className="bi bi-zoom-in me-1" />
                        {lang === 'gu' ? 'Zoom karo' : 'Tap to zoom'}
                      </span>
                    </button>
                  </div>

                  {/* Matching Numbered Steps */}
                  <div className="col-lg-5">
                    <div className="small fw-semibold text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em' }}>
                      {lang === 'gu' ? 'Arrow numbers sathe follow karo' : 'Follow the numbered arrows'}
                    </div>
                    <ol className="list-unstyled d-flex flex-column gap-2 mb-3">
                      {section.steps.map((st) => (
                        <li key={st.num} className="d-flex gap-2 align-items-start p-2 rounded border bg-light bg-opacity-50">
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
                          <span className="small">{lang === 'gu' ? st.gu : st.en}</span>
                        </li>
                      ))}
                    </ol>
                    {(section.tipEn || section.tipGu) && (
                      <div className="alert alert-info py-2 px-3 small mb-0">
                        <i className="bi bi-lightbulb me-1" />
                        <strong>{lang === 'gu' ? 'Tip: ' : 'Tip: '}</strong>
                        {lang === 'gu' ? section.tipGu : section.tipEn}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Render Free Tier & Troubleshooting Note */}
      <div className="panel mt-4">
        <div className="panel-header">
          <span className="fw-semibold">
            <i className="bi bi-wrench-adjustable me-2" />
            {lang === 'gu' ? 'Troubleshooting & Quick Notes' : 'Troubleshooting & Operational Notes'}
          </span>
        </div>
        <div className="panel-body">
          <div className="row g-3 small">
            <div className="col-md-4">
              <div className="p-3 border rounded h-100">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-moon-stars text-warning me-1" />
                  {lang === 'gu' ? '502 Bad Gateway / Slow First Load' : '502 Bad Gateway / Cold Start'}
                </div>
                <div className="text-muted">
                  {lang === 'gu'
                    ? 'Render Free tier 15 min idle pachi sleep thai jay che. Pehli request par 30–60 sec jagvama lage che — refresh karo, chalva lagse.'
                    : 'Render Free tier sleeps after 15 minutes of inactivity. The first request wakes the container (30–60s) and may briefly show 502 before recovering.'}
                </div>
              </div>
            </div>
            <div className="col-md-4">
              <div className="p-3 border rounded h-100">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-eye text-primary me-1" />
                  {lang === 'gu' ? 'Admin ne Super Admin no data nathi dekhato?' : 'Admin cannot see Super Admin records?'}
                </div>
                <div className="text-muted">
                  {lang === 'gu'
                    ? 'User Master → Admin user par "Scope" → Data Scope Override = "All" select karo ane Save karo (athva Role Master ma ADMIN role no Default Scope "All" set karo).'
                    : 'Open User Master → Scope on that Admin user → set Data Scope Override to "All" and Save (or change the ADMIN role\'s Default Data Scope to "All" in Role Master).'}
                </div>
              </div>
            </div>
            <div className="col-md-4">
              <div className="p-3 border rounded h-100">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-shield-exclamation text-danger me-1" />
                  {lang === 'gu' ? 'Device Command Disabled?' : 'Device Command Button Disabled?'}
                </div>
                <div className="text-muted">
                  {lang === 'gu'
                    ? 'Real hardware commands by default SAFE (disabled) che. Bench/Simulated device par test karo, athva Super Admin → System Settings ma safety confirmation sathe enable karo.'
                    : 'Real hardware commands stay disabled by default for safety. Test on a Bench/Simulated device, or enable explicitly as Super Admin in System Settings.'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Zoom Lightbox Modal */}
      {zoomImg && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
          style={{ background: 'rgba(15, 23, 42, 0.85)', zIndex: 2000 }}
          onClick={() => setZoomImg(null)}
          role="dialog"
          aria-modal="true"
          aria-label={zoomImg.title}
        >
          <div className="bg-white rounded shadow-lg p-2" style={{ maxWidth: '96vw', maxHeight: '94vh', overflow: 'auto' }} onClick={(e) => e.stopPropagation()}>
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
