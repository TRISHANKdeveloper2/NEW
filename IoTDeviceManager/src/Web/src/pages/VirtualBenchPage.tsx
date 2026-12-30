import React, { useEffect, useMemo, useState } from 'react';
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

export const VirtualBenchPage: React.FC = () => {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string>(params.get('simId') ?? '');
  const [editorTab, setEditorTab] = useState<'fields' | 'json'>('fields');
  const [draftJson, setDraftJson] = useState('');
  const [draftScenario, setDraftScenario] = useState('Normal');
  const [draftAckMode, setDraftAckMode] = useState('SUCCESS');
  const [draftInterval, setDraftInterval] = useState(4);
  const [draftJitter, setDraftJitter] = useState(2);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [pickDeviceId, setPickDeviceId] = useState<number>(0);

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

  const updateField = (path: string, val: unknown) => {
    try {
      const obj = JSON.parse(draftJson || '{}') as Record<string, unknown>;
      setDraftJson(JSON.stringify(setNestedValue(obj, path, val), null, 2));
    } catch {
      // ignore while raw JSON invalid
    }
  };

  const addCustomField = () => {
    const name = window.prompt('Enter field name (supports dot-path, e.g. data.pressure):');
    if (!name || !name.trim()) return;
    updateField(name.trim(), 0);
  };

  const saveConfig = async (overrides?: Partial<{ scenario: string; ackMode: string; interval: number; jitter: number; json: string }>) => {
    if (!selected) return;
    setBanner(null);
    const jsonToSave = overrides?.json ?? draftJson;
    try {
      JSON.parse(jsonToSave || '{}');
    } catch {
      setBanner({ type: 'danger', text: 'Custom JSON payload is invalid.' });
      return;
    }
    try {
      await api.put(`/api/v1/simulators/${selected.id}`, {
        scenario: overrides?.scenario ?? draftScenario,
        ackMode: overrides?.ackMode ?? draftAckMode,
        publishIntervalSeconds: overrides?.interval ?? draftInterval,
        jitterPercent: overrides?.jitter ?? draftJitter,
        customPayloadJson: jsonToSave,
      });
      setBanner({ type: 'success', text: 'Saved to database — live runner picks up changes immediately!' });
      await qc.invalidateQueries({ queryKey: ['simulators'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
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
            Simulate <strong>ANY bench device</strong> over real MQTT. Runs on the backend with state saved in MongoDB — <strong>refreshing or closing the browser will NOT stop or reset it</strong>!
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
                All bench devices are already on the Virtual Bench. To test a brand-new device (e.g. Temperature Sensor, Solar Inverter, Energy Meter, Relay), register it in <Link to="/devices">Devices &gt; Add Real Device</Link> with <strong>Bench / Simulated Device</strong> toggled ON!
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
        <div className="col-lg-4">
          <div className="panel">
            <div className="panel-header">
              <span className="fw-semibold">Bench Devices ({devices.length})</span>
              <span className="small text-muted">Live sync</span>
            </div>
            <div className="list-group list-group-flush">
              {devices.length === 0 ? (
                <div className="p-4 text-center text-muted small">
                  No devices on the Virtual Bench yet. Click <strong>Add Device to Bench</strong> to start simulating any device!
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
                    <div className="small text-muted">{s.name}</div>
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
        <div className="col-lg-8">
          {!selected ? (
            <div className="panel">
              <div className="panel-body text-center text-muted py-5">
                Select a device on the left or click <strong>Add Device to Bench</strong> to control it.
              </div>
            </div>
          ) : (
            <>
              <div className="panel mb-3">
                <div className="panel-header">
                  <div>
                    <div className="d-flex align-items-center gap-2 flex-wrap">
                      <span className="fw-bold mono fs-6">{selected.deviceCode}</span>
                      <StatusBadge state={selected.isRunning ? 'Online' : 'Unknown'} label={selected.isRunning ? 'Running (Persistent)' : 'Stopped'} />
                      <StatusBadge state={selected.pumpStatus} label={`State: ${selected.pumpStatus}`} />
                    </div>
                    <div className="small text-muted mono mt-1">PUB: {selected.telemetryTopic}</div>
                  </div>
                  <div className="d-flex gap-2 flex-wrap">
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

                  <div className="row g-2 mb-3">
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
                    <div className="col-4 col-md-2 d-flex align-items-end">
                      <button type="button" className="btn btn-sm btn-accent w-100" onClick={() => saveConfig()}>
                        Save Live
                      </button>
                    </div>
                  </div>

                  {/* One-click actions */}
                  <div className="d-flex flex-wrap gap-2 mb-3">
                    <button type="button" className="btn btn-sm btn-outline-success" onClick={() => runAction(`/api/v1/simulators/${selected.id}/publish-now`, { kind: 'telemetry' })}>
                      Send Telemetry Now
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

                  {/* Dynamic Payload Editor */}
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <div className="btn-group btn-group-sm">
                      <button type="button" className={`btn ${editorTab === 'fields' ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setEditorTab('fields')}>
                        Dynamic Fields ({parsedFields.length})
                      </button>
                      <button type="button" className={`btn ${editorTab === 'json' ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setEditorTab('json')}>
                        Raw JSON Payload
                      </button>
                    </div>
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={addCustomField}>
                      + Add Field
                    </button>
                  </div>

                  {editorTab === 'fields' ? (
                    <div className="row g-2">
                      {parsedFields.map((f) => (
                        <div key={f.path} className="col-6 col-md-4">
                          <label className="form-label small text-muted mono mb-0">{f.path}</label>
                          {f.kind === 'number' ? (
                            <input
                              type="number"
                              step="any"
                              className="form-control form-control-sm mono"
                              value={String(f.value)}
                              onChange={(e) => updateField(f.path, Number(e.target.value))}
                            />
                          ) : f.kind === 'boolean' ? (
                            <select className="form-select form-select-sm mono" value={String(f.value)} onChange={(e) => updateField(f.path, e.target.value === 'true')}>
                              <option value="true">true</option>
                              <option value="false">false</option>
                            </select>
                          ) : f.path.toLowerCase().includes('faultcode') ? (
                            <select className="form-select form-select-sm mono" value={f.value === null ? '' : String(f.value)} onChange={(e) => updateField(f.path, e.target.value === '' ? null : e.target.value)}>
                              <option value="">null (no fault)</option>
                              <option value="E_OVERCURRENT">E_OVERCURRENT</option>
                              <option value="E_DRY_RUN">E_DRY_RUN</option>
                              <option value="E_OVERTEMP">E_OVERTEMP</option>
                            </select>
                          ) : (
                            <input
                              type="text"
                              className="form-control form-control-sm mono"
                              value={f.value === null ? '' : String(f.value)}
                              onChange={(e) => updateField(f.path, e.target.value === '' && f.kind === 'null' ? null : e.target.value)}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <textarea rows={8} className="form-control form-control-sm mono" value={draftJson} onChange={(e) => setDraftJson(e.target.value)} />
                  )}
                </div>
              </div>

              {/* Persistent Live Traffic Log */}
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
                        <div key={`${l.timestampUtc}-${i}`} className="mb-1" style={{
                          color: l.direction === 'IN' ? '#38bdf8' : l.direction === 'OUT' ? '#34d399' : l.direction === 'ERR' ? '#fb7185' : '#fbbf24',
                        }}>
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
