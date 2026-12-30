import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

interface GuideStep {
  num: number;
  text: string;
}

interface GuideSection {
  id: string;
  icon: string;
  badge: string;
  route: string;
  routeLabel: string;
  image: string;
  imageAlt: string;
  title: string;
  summary: string;
  steps: GuideStep[];
  tip?: string;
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
    title: '1. Dashboard & Navigation Overview',
    summary: 'Monitor real broker connections, online/offline devices, running pumps, faults, alerts, and 24-hour message traffic — with zero fake readings.',
    steps: [
      {
        num: 1,
        text: 'Use the left Sidebar to switch between Dashboard, Devices, Broker Master, MQTT Explorer, Reports, Simulation Lab, and Administration.',
      },
      {
        num: 2,
        text: 'Check the top Safety Status pill: "Actuation Safe (Disabled)" means physical relay commands cannot fire accidentally.',
      },
      {
        num: 3,
        text: 'Review live KPI cards (Brokers, Online/Offline/Unknown Devices, Running Pumps, Faults, Messages) filtered by Site if needed.',
      },
      {
        num: 4,
        text: 'Click "Help & Guide" in the sidebar anytime to reopen this visual manual.',
      },
    ],
    tip: 'If a device shows "WaitingForFirstMessage", it is saved correctly and simply waiting for real MQTT data from the broker or Virtual Bench.',
  },
  {
    id: 'sites-types',
    icon: 'bi-geo-alt',
    badge: 'Setup Step 1',
    route: '/admin/sites',
    routeLabel: 'Open Sites & Types',
    image: '/help/02-sites-types.png',
    imageAlt: 'Annotated Sites and Dynamic Device Types screen with arrows on coordinates, delete/edit buttons, and New Type button',
    title: '2. Create Sites (with GPS) & Dynamic Device Types',
    summary: 'Start by creating a Site (with optional Latitude/Longitude) and adding any custom Device Type (Sensor, Meter, Relay, Pump, etc.) dynamically without code changes.',
    steps: [
      {
        num: 1,
        text: 'Enter Site Code, Name, Location, and optional Latitude / Longitude. Click the "Use GPS" button to auto-fill your current location.',
      },
      {
        num: 2,
        text: 'Click "Edit" to update a site or the Delete icon to safely remove an empty site (sites with active devices or brokers are protected).',
      },
      {
        num: 3,
        text: 'Click "+ New Type" to add any dynamic device category with default units, commands (START/STOP), and JSON field mappings.',
      },
      {
        num: 4,
        text: 'Saved types immediately appear in the Add Real Device wizard dropdown.',
      },
    ],
    tip: 'When Latitude and Longitude are saved, a direct Google Maps link appears right on the Site card.',
  },
  {
    id: 'brokers',
    icon: 'bi-diagram-3',
    badge: 'Setup Step 2',
    route: '/brokers',
    routeLabel: 'Open Broker Master',
    image: '/help/03-brokers.png',
    imageAlt: 'Annotated Broker Master screen showing Add Real Broker, Test Connection, and Connect/Disconnect controls',
    title: '3. Connect a Real MQTT Broker',
    summary: 'Add your TLS-secured MQTT broker (private Mosquitto, HiveMQ, EMQX, etc.), test connectivity with a temporary client ID, and connect live without restarting.',
    steps: [
      {
        num: 1,
        text: 'Click "+ Add Real Broker" and fill Host, Port (usually 8883 for TLS), Protocol (V311 / V500), Transport (TCP / WebSocket), Username, and Password.',
      },
      {
        num: 2,
        text: 'Click "Test" to verify DNS, TCP, TLS certificate, and login errors without dropping your live monitoring client.',
      },
      {
        num: 3,
        text: 'Click "Connect" (or "Disconnect" / "Reconnect") to start or stop real-time outbound MQTT monitoring.',
      },
      {
        num: 4,
        text: 'Watch the Status badge turn "Connected" and check active subscribed topics and device count.',
      },
    ],
    tip: 'Never expose plaintext port 1883 to the public internet. Broker passwords are encrypted using Security__CredentialEncryptionKey and never shown again.',
  },
  {
    id: 'devices',
    icon: 'bi-hdd-network',
    badge: 'Setup Step 3',
    route: '/devices',
    routeLabel: 'Open Devices',
    image: '/help/04-devices-wizard.png',
    imageAlt: 'Annotated Devices page showing Add Real Device button, device rows, and live availability badges',
    title: '4. Register Devices (Guided Wizard)',
    summary: 'Use the 5-step wizard to register real hardware (ESP32, PLC, Pump, Sensor) or bench test devices, pick a broker, configure topics, and map nested JSON fields.',
    steps: [
      {
        num: 1,
        text: 'Click "+ Add Real Device" to open the guided onboarding wizard.',
      },
      {
        num: 2,
        text: 'Search devices or filter by Site using the bar above the table.',
      },
      {
        num: 3,
        text: 'A saved device stays in "Waiting for first message" until an actual MQTT payload arrives on its telemetry topic (no fake Online status).',
      },
      {
        num: 4,
        text: 'Click "Open" on any device row to view live charts, raw JSON, command buttons, and diagnostics.',
      },
    ],
    tip: 'Inside the wizard, map nested JSON fields using dot paths like data.tempC → temperature or array indexes like sensors[0].v.',
  },
  {
    id: 'simulators',
    icon: 'bi-sliders',
    badge: 'Live Testing',
    route: '/simulators',
    routeLabel: 'Open Simulation Lab',
    image: '/help/05-simulators.png',
    imageAlt: 'Annotated React Simulation Lab Virtual Bench showing Add Device to Bench, Start/Stop, Save Live, and Scenario controls',
    title: '5. Virtual Device Bench (React Simulator)',
    summary: 'Test any registered device without physical hardware. This persistent React page runs on the backend via MQTT, so refreshing your browser never stops or resets it.',
    steps: [
      {
        num: 1,
        text: 'Click "+ Add Device to Bench", pick any registered device (pump, sensor, meter, or custom), and add it to the simulator list.',
      },
      {
        num: 2,
        text: 'Click "Start" / "Stop" on the selected virtual device to control real MQTT telemetry publishing to your broker.',
      },
      {
        num: 3,
        text: 'Edit any JSON sensor field (voltage, temperature, humidity, status, fault) and click "Save Live" to apply changes to the next packet.',
      },
      {
        num: 4,
        text: 'Switch Scenario (Normal / Fault / Malformed JSON) and Command ACK Mode (Success / Fail / Timeout) to test alerts and command handling.',
      },
    ],
    tip: 'Because it communicates through the real MQTT broker, both Dashboard and Device Details update live just like a physical ESP32.',
  },
  {
    id: 'roles',
    icon: 'bi-shield-lock',
    badge: 'Access Control',
    route: '/admin/roles',
    routeLabel: 'Open Role Master',
    image: '/help/06-roles-datascope.png',
    imageAlt: 'Annotated Role Master page showing Scope badge, New Custom Role, Default Data Scope dropdown, Permission Matrix, and Save Role',
    title: '6. Role Master & DataScope (Own / Assigned / All)',
    summary: 'Control both what actions a role can perform (permission matrix) and which records it can see (DataScope: Own, Assigned, or All).',
    steps: [
      {
        num: 1,
        text: 'Click "New Custom Role" (or click "Matrix" on an existing role like Admin, Operator, Technician, or Viewer).',
      },
      {
        num: 2,
        text: 'Check each role\'s "Scope:" badge in the list (All = blue, Assigned = cyan, Own = yellow).',
      },
      {
        num: 3,
        text: 'Choose Default Data Scope: "Own" (created by user), "Assigned" (assigned sites/devices), or "All" (everything including Super Admin\'s records).',
      },
      {
        num: 4,
        text: 'Tick the exact module × action permissions you want, then click "Save Role". Active user sessions update immediately.',
      },
    ],
    tip: 'SUPER_ADMIN invariants stay locked and protected. Non-Super-Admins can never grant permissions or a wider DataScope than their own.',
  },
  {
    id: 'users',
    icon: 'bi-people',
    badge: 'Access Control',
    route: '/admin/users',
    routeLabel: 'Open User Master',
    image: '/help/07-users-scope.png',
    imageAlt: 'Annotated User Master page showing Add User, Data Scope Override dropdown, Direct Device Grants, and Save Assignments',
    title: '7. User Master & Per-User DataScope Override',
    summary: 'Add users, assign roles/sites/devices, issue one-time 24-hour password reset links, and override an individual user\'s DataScope without changing their role.',
    steps: [
      {
        num: 1,
        text: 'Click "Add User" to create an account (leave Initial Password blank to force a secure one-time reset link).',
      },
      {
        num: 2,
        text: 'Click "Scope" on any user row and set "Data Scope Override" to "All" if you want a specific Admin to view everything Super Admin created — without promoting them to Super Admin.',
      },
      {
        num: 3,
        text: 'Or keep "Assigned" and search/tick specific Sites, Brokers, and Direct Device Grants.',
      },
      {
        num: 4,
        text: 'Click "Save Assignments" to persist changes and refresh active SignalR connections immediately.',
      },
    ],
    tip: 'Revoking a user, disabling them, or narrowing their Scope disconnects their live SignalR feed immediately.',
  },
  {
    id: 'settings',
    icon: 'bi-gear',
    badge: 'Super Admin Only',
    route: '/admin/settings',
    routeLabel: 'Open System Settings',
    image: '/help/08-settings-safety.png',
    imageAlt: 'Annotated System Settings page showing Edit Runtime Settings, Real Hardware Commands safety flag, and Add Setting button',
    title: '8. Runtime, Safety Flags & Custom Settings',
    summary: 'Super Admin can edit Read-Only Mode, MQTT Ingestion, Simulators, Real Hardware Commands, Command Timeout, and manage custom application settings live in MongoDB.',
    steps: [
      {
        num: 1,
        text: 'Click "Edit Runtime Settings" (visible and allowed only for Super Admin) to unlock runtime switches.',
      },
      {
        num: 2,
        text: 'Toggle Read-Only, MQTT Ingestion, Optional Simulators, or Real Hardware Commands. Arming real hardware commands requires checking the explicit safety confirmation box.',
      },
      {
        num: 3,
        text: 'Scroll to "Custom Application Settings" and click "+ Add Setting" to store non-secret key/value settings (password and secret keys are blocked automatically).',
      },
    ],
    tip: 'Keep Real Hardware Commands disabled until you have a private authenticated TLS broker, verified topic ACLs, and physical emergency stops tested.',
  },
  {
    id: 'console-reports',
    icon: 'bi-terminal',
    badge: 'Diagnostics',
    route: '/console',
    routeLabel: 'Open MQTT Explorer',
    image: '/help/09-console-reports.png',
    imageAlt: 'Annotated MQTT Explorer screen showing broker selector, subscribe filter, Publish Test Message, and Reports navigation link',
    title: '9. MQTT Explorer, Reports & Alerts',
    summary: 'Inspect live MQTT traffic with topic filters (+/#), run isolated test publishes, and export telemetry or message history as JSON or CSV from Reports.',
    steps: [
      {
        num: 1,
        text: 'Select a connected broker from the Broker dropdown in MQTT Explorer.',
      },
      {
        num: 2,
        text: 'Enter a topic filter (such as sim/# or devices/+/telemetry) and click "Subscribe".',
      },
      {
        num: 3,
        text: 'Use "Publish Test Message" only on isolated test/ or sim/ topics — real command topics are blocked here for hardware safety.',
      },
      {
        num: 4,
        text: 'Open "Reports & Alerts" in the sidebar to browse Alerts, Telemetry History, and MQTT Messages with UTC date filters and spreadsheet-safe CSV / JSON exports.',
      },
    ],
    tip: 'Clicking "Clear Display" in MQTT Explorer only clears your screen — it never deletes stored MongoDB history.',
  },
];

const QUICK_FLOW = [
  { num: 1, target: 'sites-types', label: 'Site & Type' },
  { num: 2, target: 'brokers', label: 'MQTT Broker' },
  { num: 3, target: 'devices', label: 'Add Device' },
  { num: 4, target: 'simulators', label: 'Live / Test' },
  { num: 5, target: 'roles', label: 'Role & Scope' },
  { num: 6, target: 'users', label: 'Assign Users' },
];

export const HelpGuidePage: React.FC = () => {
  const [query, setQuery] = useState('');
  const [zoomImg, setZoomImg] = useState<{ src: string; alt: string; title: string } | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return GUIDE_SECTIONS;
    return GUIDE_SECTIONS.filter((s) =>
      `${s.title} ${s.summary} ${s.steps.map((st) => st.text).join(' ')} ${s.tip ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [query]);

  return (
    <div>
      {/* Header */}
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-1">
            <i className="bi bi-journal-bookmark me-2" style={{ color: 'var(--iot-accent)' }} />
            Help &amp; Visual User Guide
          </h1>
          <div className="small text-muted">
            Step-by-step visual manual with annotated screenshots and arrows pointing to exact controls. Click any image to zoom.
          </div>
        </div>
      </div>

      {/* Quick Start Flow Strip */}
      <div className="panel mb-3">
        <div className="panel-body py-3">
          <div className="small fw-semibold text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em' }}>
            Quick Start Setup Order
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
                  <span>{item.label}</span>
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
                  placeholder="Search guide (e.g. DataScope, MQTT, pump)..."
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
                      className="btn p-0 w-100 border rounded overflow-hidden bg-light position-relative text-start"
                      onClick={() =>
                        setZoomImg({
                          src: section.image,
                          alt: section.imageAlt,
                          title: section.title,
                        })
                      }
                      style={{ cursor: 'zoom-in' }}
                      aria-label={`Zoom screenshot for ${section.title}`}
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
                        Tap to zoom
                      </span>
                    </button>
                  </div>

                  {/* Matching Numbered Steps */}
                  <div className="col-lg-5">
                    <div className="small fw-semibold text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em' }}>
                      Follow the numbered arrows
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
                          <span className="small">{st.text}</span>
                        </li>
                      ))}
                    </ol>
                    {section.tip && (
                      <div className="alert alert-info py-2 px-3 small mb-0">
                        <i className="bi bi-lightbulb me-1" />
                        <strong>Tip: </strong>
                        {section.tip}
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
            Troubleshooting &amp; Operational Notes
          </span>
        </div>
        <div className="panel-body">
          <div className="row g-3 small">
            <div className="col-md-4">
              <div className="p-3 border rounded h-100">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-moon-stars text-warning me-1" />
                  502 Bad Gateway / Cold Start
                </div>
                <div className="text-muted">
                  Render Free tier sleeps after 15 minutes of inactivity. The first request wakes the container (30–60s) and may briefly show 502 before recovering.
                </div>
              </div>
            </div>
            <div className="col-md-4">
              <div className="p-3 border rounded h-100">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-eye text-primary me-1" />
                  Admin cannot see Super Admin records?
                </div>
                <div className="text-muted">
                  Open User Master → Scope on that Admin user → set Data Scope Override to &ldquo;All&rdquo; and Save (or change the ADMIN role&apos;s Default Data Scope to &ldquo;All&rdquo; in Role Master).
                </div>
              </div>
            </div>
            <div className="col-md-4">
              <div className="p-3 border rounded h-100">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-shield-exclamation text-danger me-1" />
                  Device Command Button Disabled?
                </div>
                <div className="text-muted">
                  Real hardware commands stay disabled by default for safety. Test on a Bench/Simulated device, or enable explicitly as Super Admin in System Settings.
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
