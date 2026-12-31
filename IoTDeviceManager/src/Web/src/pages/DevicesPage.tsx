import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatRelative } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';
import { PageHeader, Pagination, SkeletonTable, useClientPagination } from '../components/UiPrimitives';

interface DeviceDto {
  id: number;
  deviceCode: string;
  name: string;
  siteId?: string | null;
  siteName?: string | null;
  deviceTypeName: string;
  brokerId: number;
  brokerName?: string | null;
  brokerTls: boolean;
  telemetryTopic: string;
  commandTopic?: string | null;
  allowCommands: boolean;
  availabilityState: string;
  operationalState?: string | null;
  hasFault: boolean;
  faultCode?: string | null;
  lastSeenUtc?: string | null;
  lastMessageWasRetained: boolean;
}

interface SiteDto { id: string; name: string; code: string; }
interface BrokerDto { id: number; name: string; host: string; port: number; useTls: boolean; connectionState: string; }
interface DeviceTypeDto {
  id: string;
  code: string;
  name: string;
  category: string;
  supportsCommands: boolean;
  defaultCommands: string[];
  defaultUnits: Record<string, string>;
  defaultMappings?: Record<string, string>;
}

interface PreviewResult {
  isValidJson: boolean;
  parseError?: string;
  extractedDeviceId?: string;
  mappedValues: Record<string, unknown>;
  unmappedPaths: string[];
  conversionWarnings: string[];
}

export const DevicesPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const [search, setSearch] = useState('');
  const [siteFilter, setSiteFilter] = useState('');

  const { data: devices = [], isLoading } = useQuery({
    queryKey: ['devices', search, siteFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (siteFilter) qs.set('siteId', siteFilter);
      return api.get<DeviceDto[]>(`/api/v1/devices?${qs.toString()}`);
    },
    refetchInterval: 10000,
  });

  const { data: sites = [] } = useQuery({ queryKey: ['sites'], queryFn: () => api.get<SiteDto[]>('/api/v1/sites'), enabled: hasPerm('sites.View') });
  const pg = useClientPagination(devices, 10);

  return (
    <div>
      <PageHeader
        title="Device Master"
        subtitle="Register real physical IoT devices. Devices stay in Waiting for first message until actual MQTT traffic arrives."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Devices' }]}
        actions={
          hasPerm('devices.Create') && (
            <Link to="/devices/new" className="btn btn-sm btn-accent">
              <i className="bi bi-plus-lg me-1" /> Add Real Device
            </Link>
          )
        }
      />

      <div className="panel mb-3">
        <div className="panel-body py-2">
          <div className="row g-2 align-items-center">
            <div className="col-md-5">
              <input className="form-control form-control-sm" placeholder="Search device code or name..." value={search} onChange={(e) => { setSearch(e.target.value); pg.setPage(1); }} />
            </div>
            <div className="col-md-4">
              <select className="form-select form-select-sm" value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); pg.setPage(1); }}>
                <option value="">All Sites</option>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="panel">
        {isLoading ? (
          <SkeletonTable rows={6} cols={8} />
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Site</th>
                    <th>Broker</th>
                    <th>Telemetry Topic</th>
                    <th>Availability</th>
                    <th>State</th>
                    <th>Last Seen</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.length === 0 ? (
                    <tr><td colSpan={8} className="text-center py-5 text-muted">No devices found in your scope. Click <strong>Add Real Device</strong> to onboard one.</td></tr>
                  ) : (
                    pg.pageItems.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <div className="fw-semibold mono">{d.deviceCode}</div>
                          <div className="small text-muted">{d.name} · {d.deviceTypeName}</div>
                        </td>
                        <td>{d.siteName ?? <span className="text-muted">Unassigned</span>}</td>
                        <td className="small">{d.brokerName} {d.brokerTls && <span className="badge text-bg-light border">TLS</span>}</td>
                        <td className="mono small">{d.telemetryTopic}</td>
                        <td>
                          <StatusBadge state={d.availabilityState} />
                          {d.lastMessageWasRetained && <span className="badge text-bg-light border ms-1">Retained</span>}
                        </td>
                        <td>
                          {d.operationalState ? <StatusBadge state={d.operationalState} /> : <span className="text-muted">{d.allowCommands ? '—' : 'Read-only'}</span>}
                        </td>
                        <td className="small text-muted">{formatRelative(d.lastSeenUtc)}</td>
                        <td className="text-end">
                          <Link to={`/devices/${d.id}`} className="btn btn-sm btn-outline-primary">Open</Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pg.page}
              pageSize={pg.pageSize}
              total={pg.total}
              onPageChange={pg.setPage}
              onPageSizeChange={pg.setPageSize}
            />
          </>
        )}
      </div>
    </div>
  );
};

export const DeviceWizardPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showQuickType, setShowQuickType] = useState(false);
  const [quickType, setQuickType] = useState({ code: '', name: '', category: 'Sensor', supportsCommands: false, commandsText: 'START, STOP' });

  const [form, setForm] = useState({
    siteId: '',
    deviceTypeId: '',
    deviceTypeName: '',
    deviceCode: '',
    name: '',
    location: '',
    description: '',
    serialNumber: '',
    model: '',
    firmwareVersion: '',
    brokerId: 0,
    telemetryTopic: '',
    commandTopic: '',
    statusTopic: '',
    ackTopic: '',
    qos: 1,
    allowCommands: false,
    equipmentReady: false,
    isSimulated: false,
    permittedCommands: [] as string[],
    units: {} as Record<string, string>,
    expectedIntervalSeconds: 30,
    heartbeatTimeoutSeconds: 120,
    sampleJson: '{\n  "deviceId": "PUMP001",\n  "pumpStatus": "ON",\n  "voltage": 230,\n  "current": 4.2,\n  "temperature": 42,\n  "faultCode": null\n}',
    mappingsText: '{\n  "deviceId": "deviceId",\n  "pumpStatus": "pumpStatus",\n  "voltage": "voltage",\n  "current": "current"\n}',
  });
  const [preview, setPreview] = useState<PreviewResult | null>(null);

  const { data: sites = [] } = useQuery({ queryKey: ['sites'], queryFn: () => api.get<SiteDto[]>('/api/v1/sites'), enabled: hasPerm('sites.View') });
  const { data: brokers = [] } = useQuery({ queryKey: ['brokers'], queryFn: () => api.get<BrokerDto[]>('/api/v1/brokers'), enabled: hasPerm('brokers.View') });
  const { data: types = [] } = useQuery({ queryKey: ['device-types'], queryFn: () => api.get<DeviceTypeDto[]>('/api/v1/device-types') });

  const suggestTopics = (code: string, supportsCmd: boolean) => {
    const clean = code.trim() || 'DEVICE01';
    setForm((f) => ({
      ...f,
      telemetryTopic: f.telemetryTopic || `devices/${clean}/telemetry`,
      statusTopic: f.statusTopic || `devices/${clean}/status`,
      commandTopic: supportsCmd ? (f.commandTopic || `devices/${clean}/command`) : '',
      ackTopic: supportsCmd ? (f.ackTopic || `devices/${clean}/ack`) : '',
    }));
  };

  const runPreview = async () => {
    setError(null);
    let mappings: Record<string, string> = {};
    try {
      mappings = JSON.parse(form.mappingsText || '{}');
    } catch {
      setError('Field mappings must be valid JSON (targetField -> jsonDotPath).');
      return;
    }
    try {
      const res = await api.post<PreviewResult>('/api/v1/devices/preview-mapping', {
        rawJson: form.sampleJson,
        mappings,
      });
      setPreview(res);
    } catch (err) {
      setError((err as ApiError).detail);
    }
  };

  const applyDeviceType = (typeId: string, list: DeviceTypeDto[] = types) => {
    const t = list.find((x) => x.id === typeId);
    if (!t) {
      setForm((f) => ({ ...f, deviceTypeId: '', deviceTypeName: 'Custom' }));
      return;
    }
    setForm((f) => ({
      ...f,
      deviceTypeId: t.id,
      deviceTypeName: t.name,
      allowCommands: t.supportsCommands,
      permittedCommands: t.supportsCommands ? [...(t.defaultCommands ?? [])] : [],
      units: { ...(t.defaultUnits ?? {}) },
      mappingsText: t.defaultMappings && Object.keys(t.defaultMappings).length > 0
        ? JSON.stringify(t.defaultMappings, null, 2)
        : f.mappingsText,
    }));
  };

  const createQuickType = async () => {
    setError(null);
    if (!quickType.code.trim() || !quickType.name.trim()) {
      setError('Enter both code and name for the new device type.');
      return;
    }
    try {
      const defaultCommands = quickType.supportsCommands
        ? quickType.commandsText.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
        : [];
      const created = await api.post<DeviceTypeDto>('/api/v1/device-types', {
        code: quickType.code.trim(),
        name: quickType.name.trim(),
        category: quickType.category,
        supportsCommands: quickType.supportsCommands,
        defaultCommands,
      });
      await qc.invalidateQueries({ queryKey: ['device-types'] });
      applyDeviceType(created.id, [...types, created]);
      setShowQuickType(false);
      setQuickType({ code: '', name: '', category: 'Sensor', supportsCommands: false, commandsText: 'START, STOP' });
    } catch (err) {
      setError((err as ApiError).detail);
    }
  };

  const submitDevice = async () => {
    setError(null);
    let mappings: Record<string, string> = {};
    try {
      mappings = JSON.parse(form.mappingsText || '{}');
    } catch {
      setError('Field mappings must be valid JSON.');
      return;
    }
    setSaving(true);
    try {
      await api.post('/api/v1/devices', {
        deviceCode: form.deviceCode.trim(),
        name: form.name.trim(),
        siteId: form.siteId || null,
        deviceTypeId: form.deviceTypeId || null,
        deviceTypeName: form.deviceTypeName || 'Custom',
        brokerId: form.brokerId,
        location: form.location || null,
        description: form.description || null,
        serialNumber: form.serialNumber || null,
        model: form.model || null,
        firmwareVersion: form.firmwareVersion || null,
        telemetryTopic: form.telemetryTopic.trim(),
        commandTopic: form.allowCommands ? form.commandTopic.trim() : null,
        statusTopic: form.statusTopic.trim() || null,
        ackTopic: form.allowCommands ? form.ackTopic.trim() : null,
        qos: form.qos,
        allowCommands: form.allowCommands,
        equipmentReady: form.equipmentReady,
        permittedCommands: form.allowCommands ? form.permittedCommands : [],
        expectedIntervalSeconds: form.expectedIntervalSeconds,
        heartbeatTimeoutSeconds: form.heartbeatTimeoutSeconds,
        mappings,
        units: form.units,
        isSimulated: form.isSimulated,
      });
      await qc.invalidateQueries({ queryKey: ['devices'] });
      navigate('/devices');
    } catch (err) {
      setError((err as ApiError).detail);
    } finally {
      setSaving(false);
    }
  };

  const selectedBroker = brokers.find((b) => b.id === form.brokerId);

  return (
    <div>
      <PageHeader
        title={`Add Real Device — Step ${step} of 5`}
        subtitle="Guided onboarding for physical IoT devices or isolated bench test devices."
        breadcrumbs={[
          { label: 'Dashboard', to: '/' },
          { label: 'Devices', to: '/devices' },
          { label: 'Add Real Device' },
        ]}
        backTo="/devices"
        backLabel="Back to Devices"
      />

      <div className="panel mb-3">
        <div className="panel-header">
          <span className="fw-semibold">Guided Onboarding Wizard — Step {step} of 5</span>
        </div>
        <div className="panel-body">
          {error && <div className="alert alert-danger small py-2">{error}</div>}
          <div className="d-flex gap-2 mb-3 flex-wrap">
            {['1. Identity', '2. Broker', '3. Topics & Safety', '4. Field Mapping', '5. Review'].map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                className={`btn btn-sm ${step === idx + 1 ? 'btn-accent' : 'btn-outline-secondary'}`}
                onClick={() => setStep(idx + 1)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {step === 1 && (
              <div className="row g-3">
                <div className="col-md-4">
                  <label className="form-label small fw-semibold">Site</label>
                  <select className="form-select" value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })}>
                    <option value="">Unassigned (Admin only)</option>
                    {sites.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
                  </select>
                </div>
                <div className="col-md-4">
                  <div className="d-flex justify-content-between align-items-center mb-1">
                    <label className="form-label small fw-semibold mb-0">Device Type *</label>
                    <div className="d-flex gap-2">
                      {(hasPerm('sites.Create') || hasPerm('devices.Create')) && (
                        <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => setShowQuickType((v) => !v)}>
                          + New
                        </button>
                      )}
                      <Link to="/admin/device-types" className="small text-decoration-none">Manage</Link>
                    </div>
                  </div>
                  <select className="form-select" value={form.deviceTypeId} onChange={(e) => applyDeviceType(e.target.value)}>
                    <option value="">— Select device type —</option>
                    {types.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category}{t.supportsCommands ? ' · Cmds' : ''})
                      </option>
                    ))}
                  </select>
                </div>
                {showQuickType && (
                  <div className="col-12">
                    <div className="p-3 bg-light rounded border">
                      <div className="small fw-semibold mb-2">Quick-Create Dynamic Device Type</div>
                      <div className="row g-2 align-items-end">
                        <div className="col-md-3">
                          <label className="form-label small mb-0">Code *</label>
                          <input className="form-control form-control-sm mono" placeholder="SOLAR_INV" value={quickType.code} onChange={(e) => setQuickType({ ...quickType, code: e.target.value })} />
                        </div>
                        <div className="col-md-3">
                          <label className="form-label small mb-0">Name *</label>
                          <input className="form-control form-control-sm" placeholder="Solar Inverter" value={quickType.name} onChange={(e) => setQuickType({ ...quickType, name: e.target.value })} />
                        </div>
                        <div className="col-md-2">
                          <label className="form-label small mb-0">Category</label>
                          <select className="form-select form-select-sm" value={quickType.category} onChange={(e) => setQuickType({ ...quickType, category: e.target.value })}>
                            <option value="Sensor">Sensor</option>
                            <option value="Actuator">Actuator</option>
                            <option value="Meter">Meter</option>
                            <option value="Custom">Custom</option>
                          </select>
                        </div>
                        <div className="col-md-2">
                          <div className="form-check">
                            <input id="qt-cmd" type="checkbox" className="form-check-input" checked={quickType.supportsCommands} onChange={(e) => setQuickType({ ...quickType, supportsCommands: e.target.checked })} />
                            <label htmlFor="qt-cmd" className="form-check-label small">Commands</label>
                          </div>
                        </div>
                        <div className="col-md-2 d-flex gap-1">
                          <button type="button" className="btn btn-sm btn-accent w-100" onClick={createQuickType}>Add</button>
                          <button type="button" className="btn btn-sm btn-light" onClick={() => setShowQuickType(false)}>×</button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                <div className="col-md-4">
                  <label className="form-label small fw-semibold">Unique Device Code *</label>
                  <input className="form-control mono" value={form.deviceCode} onChange={(e) => setForm({ ...form, deviceCode: e.target.value })} placeholder="PUMP001" />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Display Name *</label>
                  <input className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Main Borewell Pump" />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Location</label>
                  <input className="form-control" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="North Pump House" />
                </div>
                <div className="col-md-4">
                  <label className="form-label small">Serial Number</label>
                  <input className="form-control mono" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small">Model</label>
                  <input className="form-control" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small">Firmware Version</label>
                  <input className="form-control mono" value={form.firmwareVersion} onChange={(e) => setForm({ ...form, firmwareVersion: e.target.value })} />
                </div>
                <div className="col-12">
                  <div className="form-check form-switch p-2 ps-5 rounded border bg-light">
                    <input
                      id="dev-is-sim"
                      type="checkbox"
                      className="form-check-input"
                      checked={form.isSimulated}
                      onChange={(e) => setForm({ ...form, isSimulated: e.target.checked })}
                    />
                    <label htmlFor="dev-is-sim" className="form-check-label small">
                      <strong>Bench / Simulated Device</strong> (leave OFF for real physical hardware; turn ON to test on the persistent React Virtual Bench)
                    </label>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="row g-3">
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Select Configured Broker *</label>
                  <select className="form-select" value={form.brokerId} onChange={(e) => setForm({ ...form, brokerId: Number(e.target.value) })}>
                    <option value={0}>— Select a real MQTT broker —</option>
                    {brokers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.host}:{b.port} · {b.useTls ? 'TLS' : 'Plain'} · {b.connectionState})
                      </option>
                    ))}
                  </select>
                </div>
                {selectedBroker && (
                  <div className="col-12">
                    <div className="p-3 bg-light rounded border small">
                      <div className="fw-semibold mb-1">Device-Side Connection Instructions</div>
                      <div className="mono">Broker: {selectedBroker.useTls ? 'mqtts://' : 'mqtt://'}{selectedBroker.host}:{selectedBroker.port}</div>
                      <div className="mono">Device Client ID: esp32-{form.deviceCode || 'DEVICE01'} (must be unique!)</div>
                      <div className="text-muted mt-2">
                        Provision a <strong>separate per-device MQTT username/password</strong> on the broker with ACLs restricted strictly to this device&apos;s topics.
                        Never give physical devices the application server password.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="row g-3">
                <div className="col-12">
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => suggestTopics(form.deviceCode, form.allowCommands)}>
                    Suggest concrete topics for {form.deviceCode || 'DEVICE01'}
                  </button>
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Telemetry Topic *</label>
                  <input className="form-control mono" value={form.telemetryTopic} onChange={(e) => setForm({ ...form, telemetryTopic: e.target.value })} placeholder="devices/PUMP001/telemetry" />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Status / LWT Topic</label>
                  <input className="form-control mono" value={form.statusTopic} onChange={(e) => setForm({ ...form, statusTopic: e.target.value })} placeholder="devices/PUMP001/status" />
                </div>
                <div className="col-md-6">
                  <div className="form-check form-switch mb-2">
                    <input id="dev-allow-cmd" type="checkbox" className="form-check-input" checked={form.allowCommands} onChange={(e) => setForm({ ...form, allowCommands: e.target.checked })} />
                    <label htmlFor="dev-allow-cmd" className="form-check-label small fw-semibold">Enable command capabilities (disable for read-only sensors)</label>
                  </div>
                  {form.allowCommands && (
                    <div className="form-check form-switch">
                      <input id="dev-ready" type="checkbox" className="form-check-input" checked={form.equipmentReady} onChange={(e) => setForm({ ...form, equipmentReady: e.target.checked })} />
                      <label htmlFor="dev-ready" className="form-check-label small">Equipment readiness &amp; physical interlocks verified</label>
                    </div>
                  )}
                </div>
                {form.allowCommands && (
                  <>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Command Topic</label>
                      <input className="form-control mono" value={form.commandTopic} onChange={(e) => setForm({ ...form, commandTopic: e.target.value })} placeholder="devices/PUMP001/command" />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Acknowledgement Topic</label>
                      <input className="form-control mono" value={form.ackTopic} onChange={(e) => setForm({ ...form, ackTopic: e.target.value })} placeholder="devices/PUMP001/ack" />
                    </div>
                  </>
                )}
                <div className="col-md-3">
                  <label className="form-label small">QoS</label>
                  <select className="form-select" value={form.qos} onChange={(e) => setForm({ ...form, qos: Number(e.target.value) })}>
                    <option value={0}>0 (At most once)</option>
                    <option value={1}>1 (At least once)</option>
                    <option value={2}>2 (Exactly once)</option>
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label small">Expected Interval (s)</label>
                  <input type="number" className="form-control" value={form.expectedIntervalSeconds} onChange={(e) => setForm({ ...form, expectedIntervalSeconds: Number(e.target.value) })} />
                </div>
                <div className="col-md-3">
                  <label className="form-label small">Heartbeat Timeout (s)</label>
                  <input type="number" className="form-control" value={form.heartbeatTimeoutSeconds} onChange={(e) => setForm({ ...form, heartbeatTimeoutSeconds: Number(e.target.value) })} />
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="row g-3">
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Sample JSON Payload</label>
                  <textarea rows={7} className="form-control mono" value={form.sampleJson} onChange={(e) => setForm({ ...form, sampleJson: e.target.value })} />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Field Mapping (target -&gt; dot.path[0])</label>
                  <textarea rows={7} className="form-control mono" value={form.mappingsText} onChange={(e) => setForm({ ...form, mappingsText: e.target.value })} />
                </div>
                <div className="col-12">
                  <button type="button" className="btn btn-sm btn-outline-primary" onClick={runPreview}>
                    <i className="bi bi-play-circle me-1" /> Preview Mapping
                  </button>
                </div>
                {preview && (
                  <div className="col-12">
                    <div className={`alert alert-${preview.isValidJson ? 'info' : 'danger'} small mb-0`}>
                      {preview.isValidJson ? (
                        <>
                          <div><strong>Extracted Device ID:</strong> <span className="mono">{preview.extractedDeviceId ?? '(none)'}</span></div>
                          <div className="mt-1"><strong>Mapped Values:</strong> <span className="mono">{JSON.stringify(preview.mappedValues)}</span></div>
                          {preview.unmappedPaths.length > 0 && (
                            <div className="mt-1 text-muted"><strong>Unmapped fields:</strong> <span className="mono">{preview.unmappedPaths.join(', ')}</span></div>
                          )}
                        </>
                      ) : preview.parseError}
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === 5 && (
              <div className="small">
                <div className="p-3 rounded border bg-light mb-3">
                  <div><strong>Code:</strong> <span className="mono">{form.deviceCode}</span> — {form.name}</div>
                  <div><strong>Type:</strong> {form.deviceTypeName}</div>
                  <div><strong>Broker:</strong> {selectedBroker ? `${selectedBroker.name} (${selectedBroker.host}:${selectedBroker.port})` : 'Not selected'}</div>
                  <div><strong>Telemetry Topic:</strong> <span className="mono">{form.telemetryTopic}</span></div>
                  <div><strong>Commands:</strong> {form.allowCommands ? `Enabled (${form.commandTopic})` : 'Read-only (telemetry only)'}</div>
                </div>
                <div className="alert alert-warning py-2 mb-0">
                  Firmware must already be provisioned with broker access, unique client credentials, and matching topics. After saving, this device remains in <strong>Waiting for first message</strong> until real MQTT traffic arrives.
                </div>
              </div>
            )}

            <div className="d-flex justify-content-between mt-4 pt-3 border-top">
              <button type="button" className="btn btn-outline-secondary" disabled={step === 1} onClick={() => setStep((s) => s - 1)}>
                Previous
              </button>
              <div className="d-flex gap-2">
                <Link to="/devices" className="btn btn-light">Cancel</Link>
                {step < 5 ? (
                  <button type="button" className="btn btn-accent" onClick={() => setStep((s) => s + 1)}>
                    Next Step
                  </button>
                ) : (
                  <button type="button" className="btn btn-accent" disabled={saving || !form.deviceCode || !form.brokerId || !form.telemetryTopic} onClick={submitDevice}>
                    {saving && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                    {saving ? 'Registering...' : 'Save Real Device'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
    </div>
  );
};
