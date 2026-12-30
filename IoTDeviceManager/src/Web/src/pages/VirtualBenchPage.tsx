import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatRelative } from '../api';
import { StatusBadge } from '../components/StatusBadge';

interface SimLogEntry {
  timestampUtc: string;
  direction: string;
  topic: string;
  summary: string;
}

interface SimDevice {
  id: string;
  linkedDeviceId?: number | null;
  deviceCode: string;
  name: string;
  brokerId: number;
  topicNamespace: string;
  telemetryTopic: string;
  statusTopic?: string | null;
  commandTopic?: string | null;
  ackTopic?: string | null;
  scenario: string;
  ackMode: string;
  customPayloadJson?: string | null;
  jitterPercent: number;
  publishIntervalSeconds: number;
  isRunning: boolean;
  pumpStatus: string;
  pendingCommandId?: string | null;
  pendingCommandName?: string | null;
  pendingCommandAtUtc?: string | null;
  lastPublishedUtc?: string | null;
  lastCommandReceivedUtc?: string | null;
  lastError?: string | null;
  recentLogs: SimLogEntry[];
}

interface EligibleDevice {
  id: number;
  deviceCode: string;
  name: string;
  deviceTypeName: string;
  brokerId: number;
  telemetryTopic: string;
  allowCommands: boolean;
  availabilityState: string;
  alreadyOnBench: boolean;
}

interface SimListResp {
  enabled: boolean;
  devices: SimDevice[];
  eligibleDevices: EligibleDevice[];
}

interface FlatField {
  path: string;
  value: string | number | boolean | null;
  kind: 'number' | 'boolean' | 'string' | 'null';
}

interface SliderSpec {
  min: number;
  max: number;
  step: number;
  unit: string;
}

function getSliderSpec(path: string, value: number): SliderSpec {
  const k = path.toLowerCase();
  if (k.includes('volt')) {
    if (value >= 150 && value <= 270) return { min: 180, max: 260, step: 0.5, unit: 'V' };
    return { min: 0, max: Math.max(500, Math.ceil(value * 1.4)), step: 0.5, unit: 'V' };
  }
  if (k.includes('curr') || k.includes('amp')) {
    return { min: 0, max: Math.max(15, Math.ceil(value * 2)), step: 0.1, unit: 'A' };
  }
  if (k.includes('press') || k.includes('bar')) {
    return { min: 0, max: Math.max(6, Math.ceil(value * 2)), step: 0.1, unit: 'bar' };
  }
  if (k.includes('flow')) {
    return { min: 0, max: Math.max(60, Math.ceil(value * 2)), step: 0.5, unit: 'L/min' };
  }
  if (k.includes('temp')) {
    return { min: -10, max: Math.max(110, Math.ceil(value + 30)), step: 0.5, unit: '°C' };
  }
  if (
    k.includes('level') ||
    k.includes('humid') ||
    k === 'rh' ||
    k.endsWith('.rh') ||
    k.includes('batt') ||
    k.includes('soc') ||
    k.includes('pct') ||
    k.includes('percent')
  ) {
    return { min: 0, max: 100, step: 1, unit: '%' };
  }
  if (k.includes('rpm') || k.includes('speed')) {
    return { min: 0, max: Math.max(3600, Math.ceil(value * 1.5)), step: 10, unit: 'RPM' };
  }
  if (k.includes('power') || k.endsWith('kw') || k.includes('watt')) {
    return { min: 0, max: Math.max(50, Math.ceil(value * 2)), step: 0.1, unit: 'kW' };
  }
  if (k.includes('freq') || k.endsWith('hz')) {
    return { min: 45, max: 65, step: 0.1, unit: 'Hz' };
  }
  const abs = Math.abs(value);
  return {
    min: value < 0 ? Math.floor(value * 1.5) : 0,
    max: Math.max(100, Math.ceil(abs * 2 || 100)),
    step: Number.isInteger(value) ? 1 : 0.1,
    unit: '',
  };
}

function flattenJson(obj: Record<string, unknown>, prefix = ''): FlatField[] {
  const out: FlatField[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...flattenJson(v as Record<string, unknown>, path));
    } else if (typeof v === 'number') {
      out.push({ path, value: v, kind: 'number' });
    } else if (typeof v === 'boolean') {
      out.push({ path, value: v, kind: 'boolean' });
    } else if (v === null) {
      out.push({ path, value: null, kind: 'null' });
    } else {
      out.push({ path, value: String(v), kind: 'string' });
    }
  }
  return out;
}

function setNestedValue(obj: Record<string, unknown>, path: string, val: unknown): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
  const parts = path.split('.');
  let curr: Record<string, unknown> = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (typeof curr[p] !== 'object' || curr[p] === null) curr[p] = {};
    curr = curr[p] as Record<string, unknown>;
  }
  curr[parts[parts.length - 1]] = val;
  return clone;
}

function deleteNestedKey(obj: Record<string, unknown>, path: string): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
  const parts = path.split('.');
  let curr: Record<string, unknown> = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = curr[parts[i]];
    if (typeof next !== 'object' || next === null) return clone;
    curr = next as Record<string, unknown>;
  }
  delete curr[parts[parts.length - 1]];
  return clone;
}

export const VirtualBenchPage: React.FC = () => {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string>(params.get('simId') ?? '');
  const [editorTab, setEditorTab] = useState<'sliders' | 'json'>('sliders');
  const [draftJson, setDraftJson] = useState('');
  const [draftScenario, setDraftScenario] = useState('Normal');
  const [draftAckMode, setDraftAckMode] = useState('SUCCESS');
  const [draftInterval, setDraftInterval] = useState(4);
  const [draftJitter, setDraftJitter] = useState(2);
  const [autoSaveLive, setAutoSaveLive] = useState(true);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [pickDeviceId, setPickDeviceId] = useState<number>(0);

  // Add new dynamic field inline form
  const [showAddField, setShowAddField] = useState(false);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldKind, setNewFieldKind] = useState<'number' | 'string' | 'boolean' | 'null'>('number');

  const autoSaveTimerRef = useRef<number | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['simulators'],
    queryFn: () => api.get<SimListResp>('/api/v1/simulators'),
    refetchInterval: 2500,
  });

  const devices = useMemo(() => data?.devices ?? [], [data?.devices]);
  const selected = useMemo(
    () => devices.find((d) => d.id === selectedId) ?? devices[0] ?? null,
    [devices, selectedId],
  );

  // Restore selected simulator on refresh via URL query + sync draft only when switching devices
  useEffect(() => {
    if (selected && selected.id !== selectedId) {
      setSelectedId(selected.id);
    }
  }, [selected, selectedId]);

  useEffect(() => {
    if (!selected) return;
    setDraftJson(selected.customPayloadJson ?? '{}');
    setDraftScenario(selected.scenario);
    setDraftAckMode(selected.ackMode);
    setDraftInterval(selected.publishIntervalSeconds);
    setDraftJitter(selected.jitterPercent);
    setLastSavedAt(null);
    if (params.get('simId') !== selected.id) {
      setParams({ simId: selected.id }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // If user navigated with ?deviceId=1, auto-select the linked bench simulator
  useEffect(() => {
    const devParam = params.get('deviceId');
    if (devParam && devices.length > 0) {
      const match = devices.find((d) => String(d.linkedDeviceId) === devParam);
      if (match) setSelectedId(match.id);
    }
  }, [params, devices]);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  const parsedFields = useMemo<FlatField[]>(() => {
    try {
      const obj = JSON.parse(draftJson || '{}');
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        return flattenJson(obj as Record<string, unknown>);
      }
      return [];
    } catch {
      return [];
    }
  }, [draftJson]);

  const numericFields = useMemo(() => parsedFields.filter((f) => f.kind === 'number'), [parsedFields]);
  const otherFields = useMemo(() => parsedFields.filter((f) => f.kind !== 'number'), [parsedFields]);

  const saveConfig = async (
    overrides?: Partial<{ scenario: string; ackMode: string; interval: number; jitter: number; json: string; silent: boolean; pumpStatus: string }>,
  ) => {
    if (!selected) return;
    if (!overrides?.silent) setBanner(null);
    const jsonToSave = overrides?.json ?? draftJson;
    try {
      JSON.parse(jsonToSave || '{}');
    } catch {
      setBanner({ type: 'danger', text: 'Custom JSON payload is invalid.' });
      return;
    }
    setSaving(true);
    try {
      await api.put(`/api/v1/simulators/${selected.id}`, {
        scenario: overrides?.scenario ?? draftScenario,
        ackMode: overrides?.ackMode ?? draftAckMode,
        publishIntervalSeconds: overrides?.interval ?? draftInterval,
        jitterPercent: overrides?.jitter ?? draftJitter,
        customPayloadJson: jsonToSave,
        pumpStatus: overrides?.pumpStatus,
      });
      setLastSavedAt(new Date().toLocaleTimeString());
      if (!overrides?.silent) {
        setBanner({ type: 'success', text: 'Saved to database — live runner picks up changes immediately!' });
      }
      await qc.invalidateQueries({ queryKey: ['simulators'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSaving(false);
    }
  };

  const scheduleAutoSave = (nextJson: string, pumpStatusOverride?: string) => {
    if (!autoSaveLive || !selected) return;
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      void saveConfig({ json: nextJson, silent: true, pumpStatus: pumpStatusOverride });
    }, 350);
  };

  const updateField = (path: string, val: unknown, pumpStatusOverride?: string) => {
    try {
      const obj = JSON.parse(draftJson || '{}') as Record<string, unknown>;
      const nextJson = JSON.stringify(setNestedValue(obj, path, val), null, 2);
      setDraftJson(nextJson);
      scheduleAutoSave(nextJson, pumpStatusOverride);
    } catch {
      // ignore while raw JSON invalid
    }
  };

  const removeField = (path: string) => {
    try {
      const obj = JSON.parse(draftJson || '{}') as Record<string, unknown>;
      const nextJson = JSON.stringify(deleteNestedKey(obj, path), null, 2);
      setDraftJson(nextJson);
      scheduleAutoSave(nextJson);
    } catch {
      // ignore
    }
  };

  const handleAddField = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFieldName.trim();
    if (!name) return;
    const defaultVal = newFieldKind === 'number' ? 0 : newFieldKind === 'boolean' ? false : newFieldKind === 'null' ? null : '';
    updateField(name, defaultVal);
    setNewFieldName('');
    setShowAddField(false);
  };

  const addBenchDevice = async () => {
    if (!pickDeviceId) return;
    setBanner(null);
    try {
      const created = await api.post<SimDevice>('/api/v1/simulators', { linkedDeviceId: pickDeviceId });
      setShowAdd(false);
      setPickDeviceId(0);
      setSelectedId(created.id);
      setBanner({ type: 'success', text: `Added '${created.deviceCode}' to persistent Virtual Bench.` });
      await qc.invalidateQueries({ queryKey: ['simulators'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const runAction = async (path: string, body?: unknown, okText?: string) => {
    setBanner(null);
    try {
      const res = await api.post<{ message?: string }>(path, body);
      setBanner({ type: 'info', text: res?.message ?? okText ?? 'Done.' });
      await qc.invalidateQueries({ queryKey: ['simulators'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const removeSim = async (s: SimDevice) => {
    if (!window.confirm(`Stop and remove '${s.deviceCode}' from the Virtual Bench? (The device record itself stays intact.)`)) return;
    try {
      await api.del(`/api/v1/simulators/${s.id}`);
      setSelectedId('');
      await qc.invalidateQueries({ queryKey: ['simulators'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const hasFaultActive = otherFields.some((f) => f.path.toLowerCase().includes('fault') && f.value !== null && String(f.value).trim() !== '');
  const isDeviceOn = selected?.pumpStatus?.toUpperCase() === 'ON';

  if (isLoading) return <div className="alert alert-light border">Loading persistent Virtual Bench...</div>;

  if (!data?.enabled) {
    return (
      <div className="alert alert-secondary">
        The optional Virtual Bench Simulation Lab is currently disabled (<span className="mono">Simulators__Enabled=false</span>).
        Real-only mode is active.
      </div>
    );
  }

  const eligibleNotAdded = data.eligibleDevices.filter((d) => !d.alreadyOnBench);

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0">
            React Virtual Device Bench <span className="badge text-bg-info fs-6 align-middle ms-1">Persistent</span>
          </h1>
          <small className="text-muted">
            Interactive sliders, value inputs, and live MQTT controls for <strong>ANY bench device</strong>. State saves in MongoDB — refreshing or closing the browser will NOT stop or reset it.
          </small>
        </div>
        <button type="button" className="btn btn-sm btn-accent" onClick={() => setShowAdd((v) => !v)}>
          <i className="bi bi-plus-lg me-1" /> Add Device to Bench
        </button>
      </div>

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      {showAdd && (
        <div className="panel mb-3">
          <div className="panel-header">
            <span className="fw-semibold">Add Any Bench / Simulated Device</span>
            <button type="button" className="btn-close" aria-label="Close" onClick={() => setShowAdd(false)} />
          </div>
          <div className="panel-body">
            {eligibleNotAdded.length === 0 ? (
              <div className="small text-muted">
                All bench devices are already on the Virtual Bench. To test a brand-new device (e.g. Temperature Sensor, Solar Inverter, Energy Meter, Relay), register it in <Link to="/devices">Devices &gt; Add Real Device</Link> with <strong>Bench / Simulated Device</strong> toggled ON.
              </div>
            ) : (
              <div className="d-flex gap-2 flex-wrap align-items-center">
                <select className="form-select form-select-sm" style={{ maxWidth: 420 }} value={pickDeviceId} onChange={(e) => setPickDeviceId(Number(e.target.value))}>
                  <option value={0}>— Select a bench device —</option>
                  {eligibleNotAdded.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.deviceCode} — {d.name} ({d.deviceTypeName}) · {d.telemetryTopic}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn btn-sm btn-accent" disabled={!pickDeviceId} onClick={addBenchDevice}>
                  Add to Bench
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="row g-3">
        {/* Left: Persistent Bench Device List */}
        <div className="col-lg-3">
          <div className="panel">
            <div className="panel-header">
              <span className="fw-semibold">Bench Devices ({devices.length})</span>
              <span className="small text-muted">Live sync</span>
            </div>
            <div className="list-group list-group-flush">
              {devices.length === 0 ? (
                <div className="p-4 text-center text-muted small">
                  No devices on the Virtual Bench yet. Click <strong>Add Device to Bench</strong> to start simulating any device.
                </div>
              ) : (
                devices.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`list-group-item list-group-item-action text-start ${selected?.id === s.id ? 'bg-light border-start border-4 border-info' : ''}`}
                    onClick={() => setSelectedId(s.id)}
                  >
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <span className="fw-semibold mono">{s.deviceCode}</span>
                      <StatusBadge state={s.isRunning ? 'Online' : 'Unknown'} label={s.isRunning ? 'Running' : 'Stopped'} />
                    </div>
                    <div className="small text-muted text-truncate">{s.name}</div>
                    <div className="d-flex justify-content-between align-items-center mt-1 small text-muted">
                      <span>State: <strong className="mono">{s.pumpStatus}</strong></span>
                      <span>{s.lastPublishedUtc ? formatRelative(s.lastPublishedUtc) : 'Never'}</span>
                    </div>
                    {s.pendingCommandId && (
                      <div className="badge text-bg-warning mt-1">ACK Held: {s.pendingCommandName}</div>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right: Active Virtual Device Workspace */}
        <div className="col-lg-9">
          {!selected ? (
            <div className="panel">
              <div className="panel-body text-center text-muted py-5">
                Select a device on the left or click <strong>Add Device to Bench</strong> to control it.
              </div>
            </div>
          ) : (
            <>
              {/* 1. Device Header + Spinning State Indicator + Stream Controls */}
              <div className="panel mb-3">
                <div className="panel-header flex-wrap gap-2">
                  <div className="d-flex align-items-center gap-3">
                    <svg
                      width="52"
                      height="52"
                      viewBox="0 0 100 100"
                      aria-label={`Virtual device state: ${selected.pumpStatus}`}
                      className="flex-shrink-0"
                    >
                      <circle
                        cx="50"
                        cy="50"
                        r="44"
                        fill="#0f172a"
                        stroke={hasFaultActive ? '#e11d48' : isDeviceOn ? '#14b8a6' : '#64748b'}
                        strokeWidth="6"
                      />
                      <g className={selected.isRunning && isDeviceOn ? 'sim-impeller-spin' : ''} style={{ transformOrigin: '50px 50px' }}>
                        <path d="M50 18 L58 44 L50 50 L42 44 Z" fill={hasFaultActive ? '#fb7185' : isDeviceOn ? '#14b8a6' : '#94a3b8'} />
                        <path d="M82 50 L56 58 L50 50 L56 42 Z" fill={hasFaultActive ? '#fb7185' : isDeviceOn ? '#14b8a6' : '#94a3b8'} />
                        <path d="M50 82 L42 56 L50 50 L58 56 Z" fill={hasFaultActive ? '#fb7185' : isDeviceOn ? '#14b8a6' : '#94a3b8'} />
                        <path d="M18 50 L44 42 L50 50 L44 58 Z" fill={hasFaultActive ? '#fb7185' : isDeviceOn ? '#14b8a6' : '#94a3b8'} />
                        <circle cx="50" cy="50" r="8" fill="#f8fafc" />
                      </g>
                    </svg>
                    <div>
                      <div className="d-flex align-items-center gap-2 flex-wrap">
                        <span className="fw-bold mono fs-6">{selected.deviceCode}</span>
                        <StatusBadge state={selected.isRunning ? 'Online' : 'Unknown'} label={selected.isRunning ? 'Running (Persistent)' : 'Stopped'} />
                        <StatusBadge state={hasFaultActive ? 'Fault' : selected.pumpStatus} label={hasFaultActive ? 'FAULT' : `State: ${selected.pumpStatus}`} />
                      </div>
                      <div className="small text-muted mono mt-1">
                        TELEMETRY: {selected.telemetryTopic}
                        {selected.commandTopic && ` · CMD: ${selected.commandTopic}`}
                      </div>
                    </div>
                  </div>
                  <div className="d-flex gap-2 flex-wrap align-items-center">
                    {selected.linkedDeviceId && (
                      <Link to={`/devices/${selected.linkedDeviceId}`} className="btn btn-sm btn-outline-secondary">
                        Live Device ↗
                      </Link>
                    )}
                    {selected.isRunning ? (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => runAction(`/api/v1/simulators/${selected.id}/stop`)}>
                        <i className="bi bi-stop-fill me-1" /> Stop
                      </button>
                    ) : (
                      <button type="button" className="btn btn-sm btn-accent" onClick={() => runAction(`/api/v1/simulators/${selected.id}/start`)}>
                        <i className="bi bi-play-fill me-1" /> Start Stream
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Remove ${selected.deviceCode}`} onClick={() => removeSim(selected)}>
                      <i className="bi bi-trash" />
                    </button>
                  </div>
                </div>

                <div className="panel-body">
                  {selected.lastError && (
                    <div className="alert alert-danger small py-2 mb-2">{selected.lastError}</div>
                  )}

                  {selected.pendingCommandId && (
                    <div className="alert alert-warning small d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
                      <span>
                        <strong>Held Command:</strong> <span className="mono">{selected.pendingCommandName}</span> ({selected.pendingCommandId})
                      </span>
                      <div className="d-flex gap-2">
                        <button type="button" className="btn btn-sm btn-success" onClick={() => runAction(`/api/v1/simulators/${selected.id}/release-ack`, { status: 'SUCCESS' })}>
                          Send SUCCESS ACK
                        </button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => runAction(`/api/v1/simulators/${selected.id}/release-ack`, { status: 'FAILED' })}>
                          Send FAILED ACK
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Stream Settings Row */}
                  <div className="row g-2 mb-3 align-items-end">
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold mb-1">Scenario</label>
                      <select className="form-select form-select-sm" value={draftScenario} onChange={(e) => setDraftScenario(e.target.value)}>
                        <option value="Normal">Normal</option>
                        <option value="Fault">Fault</option>
                        <option value="MalformedJson">Malformed JSON</option>
                        <option value="Offline">Offline (Silent)</option>
                      </select>
                    </div>
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold mb-1">Command ACK Mode</label>
                      <select className="form-select form-select-sm" value={draftAckMode} onChange={(e) => setDraftAckMode(e.target.value)}>
                        <option value="SUCCESS">Auto SUCCESS</option>
                        <option value="FAILED">Auto FAILED</option>
                        <option value="HOLD">HOLD (Manual / Late ACK)</option>
                      </select>
                    </div>
                    <div className="col-4 col-md-2">
                      <label className="form-label small fw-semibold mb-1">Interval (s)</label>
                      <input type="number" min={2} max={120} className="form-control form-control-sm mono" value={draftInterval} onChange={(e) => setDraftInterval(Number(e.target.value))} />
                    </div>
                    <div className="col-4 col-md-2">
                      <label className="form-label small fw-semibold mb-1">Jitter (%)</label>
                      <input type="number" min={0} max={25} step={0.5} className="form-control form-control-sm mono" value={draftJitter} onChange={(e) => setDraftJitter(Number(e.target.value))} />
                    </div>
                    <div className="col-4 col-md-2">
                      <button type="button" className="btn btn-sm btn-accent w-100" disabled={saving} onClick={() => saveConfig()}>
                        {saving ? 'Saving...' : 'Save Live'}
                      </button>
                    </div>
                  </div>

                  {/* Quick One-Click MQTT Actions */}
                  <div className="d-flex flex-wrap gap-2 align-items-center justify-content-between mb-3 pb-3 border-bottom">
                    <div className="d-flex flex-wrap gap-2">
                      <button type="button" className="btn btn-sm btn-success" onClick={() => runAction(`/api/v1/simulators/${selected.id}/publish-now`, { kind: 'telemetry' })}>
                        <i className="bi bi-send me-1" /> Send Telemetry Now
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => runAction(`/api/v1/simulators/${selected.id}/publish-now`, { kind: 'online' })}>
                        Send ONLINE
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => runAction(`/api/v1/simulators/${selected.id}/publish-now`, { kind: 'offline' })}>
                        Send OFFLINE
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-warning" onClick={() => runAction(`/api/v1/simulators/${selected.id}/publish-now`, { kind: 'malformed' })}>
                        Malformed JSON
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => runAction(`/api/v1/simulators/${selected.id}/publish-now`, { kind: 'spoof' })}>
                        Spoof ID
                      </button>
                    </div>
                    <div className="d-flex align-items-center gap-2 small">
                      <div className="form-check form-switch mb-0">
                        <input
                          id="autoSaveSwitch"
                          type="checkbox"
                          className="form-check-input"
                          checked={autoSaveLive}
                          onChange={(e) => setAutoSaveLive(e.target.checked)}
                        />
                        <label htmlFor="autoSaveSwitch" className="form-check-label fw-semibold">Auto-sync sliders</label>
                      </div>
                      {lastSavedAt && <span className="badge text-bg-success-subtle text-success border">Synced {lastSavedAt}</span>}
                    </div>
                  </div>

                  {/* 2. Interactive Sensor Sliders & Value Inputs */}
                  <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                    <div className="btn-group btn-group-sm">
                      <button type="button" className={`btn ${editorTab === 'sliders' ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setEditorTab('sliders')}>
                        <i className="bi bi-sliders2 me-1" /> Sliders &amp; Controls ({parsedFields.length})
                      </button>
                      <button type="button" className={`btn ${editorTab === 'json' ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setEditorTab('json')}>
                        <i className="bi bi-braces me-1" /> Raw JSON Payload
                      </button>
                    </div>
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setShowAddField((v) => !v)}>
                      <i className="bi bi-plus-lg me-1" /> Add Field / Slider
                    </button>
                  </div>

                  {showAddField && (
                    <form onSubmit={handleAddField} className="p-2 mb-3 rounded border bg-light row g-2 align-items-end">
                      <div className="col-md-5">
                        <label className="form-label small fw-semibold mb-1">Field Path (dot-path supported)</label>
                        <input
                          className="form-control form-control-sm mono"
                          placeholder="e.g. data.pressure or humidity"
                          value={newFieldName}
                          onChange={(e) => setNewFieldName(e.target.value)}
                          required
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold mb-1">Control Type</label>
                        <select
                          className="form-select form-select-sm"
                          value={newFieldKind}
                          onChange={(e) => setNewFieldKind(e.target.value as 'number' | 'string' | 'boolean' | 'null')}
                        >
                          <option value="number">Number (Slider + Input)</option>
                          <option value="string">Text / Status</option>
                          <option value="boolean">Boolean (ON/OFF Switch)</option>
                          <option value="null">Nullable (e.g. faultCode)</option>
                        </select>
                      </div>
                      <div className="col-md-3 d-flex gap-1">
                        <button type="submit" className="btn btn-sm btn-accent flex-grow-1">Add</button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setShowAddField(false)}>Cancel</button>
                      </div>
                    </form>
                  )}

                  {editorTab === 'sliders' ? (
                    <>
                      {/* Numeric Sliders + Exact Value Inputs */}
                      {numericFields.length > 0 && (
                        <div className="row g-3 mb-3">
                          {numericFields.map((f) => {
                            const numVal = Number(f.value ?? 0);
                            const spec = getSliderSpec(f.path, numVal);
                            const sliderMin = Math.min(spec.min, numVal);
                            const sliderMax = Math.max(spec.max, numVal);
                            return (
                              <div key={f.path} className="col-12 col-md-6 col-xl-4">
                                <div className="p-2 px-3 rounded border bg-light bg-opacity-50 h-100">
                                  <div className="d-flex justify-content-between align-items-center mb-1 gap-1">
                                    <label className="form-label small fw-semibold mono mb-0 text-truncate" title={f.path}>
                                      {f.path}
                                    </label>
                                    <div className="d-flex align-items-center gap-1 flex-shrink-0">
                                      <span className="badge text-bg-dark mono">
                                        {numVal}{spec.unit ? ` ${spec.unit}` : ''}
                                      </span>
                                      <button
                                        type="button"
                                        className="btn btn-sm p-0 text-muted border-0 bg-transparent"
                                        aria-label={`Remove ${f.path}`}
                                        title={`Remove ${f.path}`}
                                        onClick={() => removeField(f.path)}
                                      >
                                        <i className="bi bi-x" />
                                      </button>
                                    </div>
                                  </div>
                                  <input
                                    type="range"
                                    className="form-range mb-1"
                                    min={sliderMin}
                                    max={sliderMax}
                                    step={spec.step}
                                    value={numVal}
                                    onChange={(e) => updateField(f.path, Number(e.target.value))}
                                  />
                                  <div className="d-flex align-items-center gap-2">
                                    <span className="small text-muted mono">{sliderMin}</span>
                                    <input
                                      type="number"
                                      step="any"
                                      className="form-control form-control-sm mono text-center"
                                      value={String(f.value)}
                                      onChange={(e) => updateField(f.path, Number(e.target.value))}
                                    />
                                    <span className="small text-muted mono">{sliderMax}</span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Status, Toggle, Fault & Text Fields */}
                      {otherFields.length > 0 && (
                        <div className="row g-2">
                          {otherFields.map((f) => {
                            const lower = f.path.toLowerCase();
                            const isStatusField = lower.includes('pumpstatus') || lower === 'status' || lower === 'state' || lower.includes('relay');
                            const isFaultField = lower.includes('faultcode');
                            return (
                              <div key={f.path} className="col-12 col-sm-6 col-md-4">
                                <div className="p-2 rounded border h-100">
                                  <div className="d-flex justify-content-between align-items-center mb-1">
                                    <label className="form-label small text-muted mono mb-0">{f.path}</label>
                                    {lower !== 'deviceid' && lower !== 'id' && (
                                      <button
                                        type="button"
                                        className="btn btn-sm p-0 text-muted border-0 bg-transparent"
                                        aria-label={`Remove ${f.path}`}
                                        title={`Remove ${f.path}`}
                                        onClick={() => removeField(f.path)}
                                      >
                                        <i className="bi bi-x" />
                                      </button>
                                    )}
                                  </div>

                                  {f.kind === 'boolean' ? (
                                    <div className="form-check form-switch mt-1">
                                      <input
                                        id={`sw-${f.path}`}
                                        type="checkbox"
                                        className="form-check-input"
                                        checked={Boolean(f.value)}
                                        onChange={(e) => updateField(f.path, e.target.checked)}
                                      />
                                      <label htmlFor={`sw-${f.path}`} className="form-check-label small mono fw-semibold">
                                        {f.value ? 'true (ON)' : 'false (OFF)'}
                                      </label>
                                    </div>
                                  ) : isFaultField ? (
                                    <select
                                      className="form-select form-select-sm mono"
                                      value={f.value === null ? '' : String(f.value)}
                                      onChange={(e) => updateField(f.path, e.target.value === '' ? null : e.target.value)}
                                    >
                                      <option value="">null (no fault)</option>
                                      <option value="E_OVERCURRENT">E_OVERCURRENT</option>
                                      <option value="E_DRY_RUN">E_DRY_RUN</option>
                                      <option value="E_OVERTEMP">E_OVERTEMP</option>
                                      <option value="E_LOW_VOLTAGE">E_LOW_VOLTAGE</option>
                                      <option value="E_SENSOR_ERR">E_SENSOR_ERR</option>
                                    </select>
                                  ) : isStatusField ? (
                                    <div className="d-flex gap-1">
                                      <button
                                        type="button"
                                        className={`btn btn-sm flex-grow-1 ${String(f.value).toUpperCase() === 'ON' ? 'btn-success' : 'btn-outline-success'}`}
                                        onClick={() => updateField(f.path, 'ON', lower.includes('pumpstatus') ? 'ON' : undefined)}
                                      >
                                        ON
                                      </button>
                                      <button
                                        type="button"
                                        className={`btn btn-sm flex-grow-1 ${String(f.value).toUpperCase() === 'OFF' ? 'btn-secondary' : 'btn-outline-secondary'}`}
                                        onClick={() => updateField(f.path, 'OFF', lower.includes('pumpstatus') ? 'OFF' : undefined)}
                                      >
                                        OFF
                                      </button>
                                    </div>
                                  ) : (
                                    <input
                                      type="text"
                                      className="form-control form-control-sm mono"
                                      value={f.value === null ? '' : String(f.value)}
                                      onChange={(e) => updateField(f.path, e.target.value === '' && f.kind === 'null' ? null : e.target.value)}
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  ) : (
                    <textarea
                      rows={10}
                      className="form-control form-control-sm mono"
                      value={draftJson}
                      onChange={(e) => {
                        setDraftJson(e.target.value);
                        try {
                          JSON.parse(e.target.value);
                          scheduleAutoSave(e.target.value);
                        } catch {
                          // wait until valid JSON
                        }
                      }}
                    />
                  )}
                </div>
              </div>

              {/* 3. Persistent Live Traffic Log */}
              <div className="panel">
                <div className="panel-header">
                  <span className="fw-semibold">Persistent MQTT Traffic Log ({selected.recentLogs?.length ?? 0})</span>
                  <button type="button" className="btn btn-sm btn-outline-secondary py-0" onClick={() => runAction(`/api/v1/simulators/${selected.id}/clear-logs`)}>
                    Clear
                  </button>
                </div>
                <div className="panel-body">
                  <div className="json-viewer" style={{ maxHeight: 260 }}>
                    {(selected.recentLogs ?? []).length === 0 ? (
                      <div className="text-secondary">No activity yet. Click &quot;Start Stream&quot; or &quot;Send Telemetry Now&quot;.</div>
                    ) : (
                      selected.recentLogs.map((l, i) => (
                        <div
                          key={`${l.timestampUtc}-${i}`}
                          className="mb-1"
                          style={{
                            color: l.direction === 'IN' ? '#38bdf8' : l.direction === 'OUT' ? '#34d399' : l.direction === 'ERR' ? '#fb7185' : '#fbbf24',
                          }}
                        >
                          [{new Date(l.timestampUtc).toLocaleTimeString()}] {l.direction} {l.topic ? `(${l.topic}) ` : ''}{l.summary}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
