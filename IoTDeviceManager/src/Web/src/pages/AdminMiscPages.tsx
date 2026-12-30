import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatUtc } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';

interface DeviceTypeRow {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  category: string;
  supportsCommands: boolean;
  defaultCommands: string[];
  defaultUnits: Record<string, string>;
  defaultMappings: Record<string, string>;
  isBuiltIn: boolean;
  assignedDeviceCount?: number;
}

const emptyTypeForm = {
  code: '',
  name: '',
  description: '',
  category: 'Sensor',
  supportsCommands: false,
  commandsText: '',
  unitsText: '{}',
  mappingsText: '{}',
};

export const SitesPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [form, setForm] = useState({ code: '', name: '', location: '', timeZoneId: 'UTC' });
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [showTypeForm, setShowTypeForm] = useState(false);
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [typeForm, setTypeForm] = useState({ ...emptyTypeForm });
  const [savingType, setSavingType] = useState(false);

  const { data: sites = [] } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<{ id: string; code: string; name: string; location?: string; timeZoneId: string; isActive: boolean }[]>('/api/v1/sites'),
  });
  const { data: types = [] } = useQuery({
    queryKey: ['device-types'],
    queryFn: () => api.get<DeviceTypeRow[]>('/api/v1/device-types'),
  });

  const canManageTypes = hasPerm('sites.Create') || hasPerm('devices.Create') || hasPerm('sites.Edit') || hasPerm('devices.Edit');
  const canArchiveTypes = hasPerm('sites.Archive') || hasPerm('devices.Archive');

  const addSite = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await api.post('/api/v1/sites', form);
      setForm({ code: '', name: '', location: '', timeZoneId: 'UTC' });
      setMsg('Site added.');
      await qc.invalidateQueries({ queryKey: ['sites'] });
    } catch (ex) {
      setErr((ex as ApiError).detail);
    }
  };

  const openNewType = () => {
    setEditingTypeId(null);
    setTypeForm({ ...emptyTypeForm });
    setErr(null);
    setMsg(null);
    setShowTypeForm(true);
  };

  const openEditType = (t: DeviceTypeRow) => {
    setEditingTypeId(t.id);
    setTypeForm({
      code: t.code,
      name: t.name,
      description: t.description ?? '',
      category: t.category,
      supportsCommands: t.supportsCommands,
      commandsText: (t.defaultCommands ?? []).join(', '),
      unitsText: JSON.stringify(t.defaultUnits ?? {}, null, 2),
      mappingsText: JSON.stringify(t.defaultMappings ?? {}, null, 2),
    });
    setErr(null);
    setMsg(null);
    setShowTypeForm(true);
  };

  const saveDeviceType = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);

    let defaultUnits: Record<string, string> = {};
    let defaultMappings: Record<string, string> = {};
    try {
      defaultUnits = JSON.parse(typeForm.unitsText || '{}');
    } catch {
      setErr('Default Units must be valid JSON (e.g. {"voltage":"V","temperature":"°C"}).');
      return;
    }
    try {
      defaultMappings = JSON.parse(typeForm.mappingsText || '{}');
    } catch {
      setErr('Default Field Mappings must be valid JSON (e.g. {"deviceId":"id","temperature":"data.tempC"}).');
      return;
    }

    const defaultCommands = typeForm.supportsCommands
      ? typeForm.commandsText.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
      : [];

    setSavingType(true);
    try {
      const payload = {
        code: typeForm.code.trim(),
        name: typeForm.name.trim(),
        description: typeForm.description.trim() || null,
        category: typeForm.category,
        supportsCommands: typeForm.supportsCommands,
        defaultCommands,
        defaultUnits,
        defaultMappings,
      };
      if (editingTypeId) {
        await api.put(`/api/v1/device-types/${editingTypeId}`, payload);
        setMsg(`Device type '${payload.name}' updated.`);
      } else {
        await api.post('/api/v1/device-types', payload);
        setMsg(`Dynamic device type '${payload.name}' created.`);
      }
      setShowTypeForm(false);
      setEditingTypeId(null);
      await qc.invalidateQueries({ queryKey: ['device-types'] });
    } catch (ex) {
      setErr((ex as ApiError).detail);
    } finally {
      setSavingType(false);
    }
  };

  const archiveType = async (t: DeviceTypeRow) => {
    if (!window.confirm(`Archive custom device type '${t.name}'?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await api.del(`/api/v1/device-types/${t.id}`);
      setMsg(`Device type '${t.name}' archived.`);
      await qc.invalidateQueries({ queryKey: ['device-types'] });
    } catch (ex) {
      setErr((ex as ApiError).detail);
    }
  };

  return (
    <div>
      <h1 className="h4 fw-bold mb-3">Site Master &amp; Dynamic Device Types</h1>
      {err && <div className="alert alert-danger small py-2">{err}</div>}
      {msg && <div className="alert alert-success small py-2">{msg}</div>}
      <div className="row g-3">
        <div className="col-lg-5">
          <div className="panel mb-3">
            <div className="panel-header"><span className="fw-semibold">Sites ({sites.length})</span></div>
            <div className="table-responsive">
              <table className="table table-iot">
                <thead><tr><th>Code</th><th>Name</th><th>Location</th><th>Timezone</th></tr></thead>
                <tbody>
                  {sites.length === 0 ? <tr><td colSpan={4} className="text-center text-muted py-3">No sites created yet.</td></tr> : sites.map((s) => (
                    <tr key={s.id}><td className="mono fw-semibold">{s.code}</td><td>{s.name}</td><td className="small text-muted">{s.location ?? '—'}</td><td className="mono small">{s.timeZoneId}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {hasPerm('sites.Create') && (
            <div className="panel">
              <div className="panel-header"><span className="fw-semibold">Add Site</span></div>
              <form onSubmit={addSite} className="panel-body">
                <div className="row g-2">
                  <div className="col-md-4"><input className="form-control form-control-sm mono" required placeholder="FARM_A" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
                  <div className="col-md-5"><input className="form-control form-control-sm" required placeholder="Farm A" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                  <div className="col-md-3"><button type="submit" className="btn btn-sm btn-accent w-100">Add</button></div>
                  <div className="col-12"><input className="form-control form-control-sm" placeholder="Location (optional)" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
                </div>
              </form>
            </div>
          )}
        </div>
        <div className="col-lg-7">
          {showTypeForm && (
            <div className="panel mb-3">
              <div className="panel-header">
                <span className="fw-semibold">{editingTypeId ? 'Edit Device Type Template' : 'New Dynamic Device Type'}</span>
                <button type="button" className="btn-close" aria-label="Close" onClick={() => setShowTypeForm(false)} />
              </div>
              <form onSubmit={saveDeviceType} className="panel-body">
                <div className="row g-2">
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold mb-1">Code *</label>
                    <input className="form-control form-control-sm mono" required disabled={!!editingTypeId} placeholder="SOLAR_INVERTER" value={typeForm.code} onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value })} />
                  </div>
                  <div className="col-md-5">
                    <label className="form-label small fw-semibold mb-1">Display Name *</label>
                    <input className="form-control form-control-sm" required placeholder="Solar Inverter" value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold mb-1">Category</label>
                    <select className="form-select form-select-sm" value={typeForm.category} onChange={(e) => setTypeForm({ ...typeForm, category: e.target.value })}>
                      <option value="Sensor">Sensor</option>
                      <option value="Actuator">Actuator</option>
                      <option value="Meter">Meter</option>
                      <option value="Custom">Custom</option>
                    </select>
                  </div>
                  <div className="col-12">
                    <label className="form-label small mb-1">Description (optional)</label>
                    <input className="form-control form-control-sm" placeholder="Grid-tie PV inverter reporting kW, voltage, and fault code" value={typeForm.description} onChange={(e) => setTypeForm({ ...typeForm, description: e.target.value })} />
                  </div>
                  <div className="col-md-5 d-flex align-items-center pt-2">
                    <div className="form-check form-switch">
                      <input id="dt-cmd-sw" type="checkbox" className="form-check-input" checked={typeForm.supportsCommands} onChange={(e) => setTypeForm({ ...typeForm, supportsCommands: e.target.checked })} />
                      <label htmlFor="dt-cmd-sw" className="form-check-label small fw-semibold">Supports commands</label>
                    </div>
                  </div>
                  {typeForm.supportsCommands && (
                    <div className="col-md-7">
                      <label className="form-label small mb-1">Default Commands (comma-separated)</label>
                      <input className="form-control form-control-sm mono" placeholder="START, STOP, RESET_FAULT" value={typeForm.commandsText} onChange={(e) => setTypeForm({ ...typeForm, commandsText: e.target.value })} />
                    </div>
                  )}
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold mb-1">Default Units (JSON)</label>
                    <textarea rows={3} className="form-control form-control-sm mono" placeholder='{"voltage":"V","power":"kW"}' value={typeForm.unitsText} onChange={(e) => setTypeForm({ ...typeForm, unitsText: e.target.value })} />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold mb-1">Default Field Mappings (JSON)</label>
                    <textarea rows={3} className="form-control form-control-sm mono" placeholder='{"deviceId":"id","power":"data.kw"}' value={typeForm.mappingsText} onChange={(e) => setTypeForm({ ...typeForm, mappingsText: e.target.value })} />
                  </div>
                </div>
                <div className="d-flex justify-content-end gap-2 mt-3">
                  <button type="button" className="btn btn-sm btn-light" onClick={() => setShowTypeForm(false)}>Cancel</button>
                  <button type="submit" className="btn btn-sm btn-accent" disabled={savingType}>
                    {savingType ? 'Saving...' : editingTypeId ? 'Save Changes' : 'Create Device Type'}
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="panel">
            <div className="panel-header">
              <div>
                <span className="fw-semibold">Device Types ({types.length})</span>
                <div className="small text-muted">Templates auto-fill commands, units, and JSON mappings in the Add Device Wizard.</div>
              </div>
              {canManageTypes && (
                <button type="button" className="btn btn-sm btn-accent" onClick={openNewType}>
                  <i className="bi bi-plus-lg me-1" /> New Type
                </button>
              )}
            </div>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead><tr><th>Name</th><th>Category</th><th>Actuation / Commands</th><th>Devices</th><th className="text-end">Actions</th></tr></thead>
                <tbody>
                  {types.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <div className="fw-semibold">
                          {t.name}{' '}
                          {t.isBuiltIn ? <span className="badge text-bg-light border fw-normal">Built-in</span> : <span className="badge text-bg-success-subtle text-success border fw-normal">Custom</span>}
                        </div>
                        <div className="small text-muted mono">{t.code}</div>
                        {t.description && <div className="small text-muted">{t.description}</div>}
                      </td>
                      <td className="small">{t.category}</td>
                      <td className="small">
                        {t.supportsCommands ? (
                          <div className="d-flex flex-wrap gap-1">
                            {(t.defaultCommands?.length ? t.defaultCommands : ['Commands']).map((c) => (
                              <span key={c} className="badge text-bg-info-subtle text-info-emphasis border mono">{c}</span>
                            ))}
                          </div>
                        ) : (
                          <span className="badge text-bg-light border">Read-only</span>
                        )}
                      </td>
                      <td className="small">{t.assignedDeviceCount ?? 0}</td>
                      <td className="text-end text-nowrap">
                        {canManageTypes && (
                          <button type="button" className="btn btn-sm btn-outline-primary me-1" aria-label={`Edit device type ${t.name}`} onClick={() => openEditType(t)}>
                            Edit
                          </button>
                        )}
                        {!t.isBuiltIn && canArchiveTypes && (
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Archive device type ${t.name}`} title={`Archive ${t.name}`} onClick={() => archiveType(t)}>
                            <i className="bi bi-archive" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AuditPage: React.FC = () => {
  const [cat, setCat] = useState('');
  const { data } = useQuery({
    queryKey: ['audit', cat],
    queryFn: () => api.get<{ total: number; items: { id: string; timestampUtc: string; actorUsername?: string; category: string; action: string; result: string; summary?: string }[] }>(`/api/v1/audit?pageSize=60${cat ? `&category=${encodeURIComponent(cat)}` : ''}`),
  });

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0">Audit &amp; Diagnostics</h1>
          <small className="text-muted">Security, role, login, broker, and command audit trail (secrets redacted).</small>
        </div>
        <select className="form-select form-select-sm" style={{ maxWidth: 180 }} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All Categories</option>
          <option value="Auth">Auth</option>
          <option value="Users">Users</option>
          <option value="Roles">Roles</option>
          <option value="Brokers">Brokers</option>
          <option value="Devices">Devices</option>
          <option value="Commands">Commands</option>
          <option value="MqttConsole">MQTT Console</option>
        </select>
      </div>
      <div className="panel">
        <div className="table-responsive">
          <table className="table table-iot">
            <thead><tr><th>UTC Time</th><th>Actor</th><th>Category</th><th>Action</th><th>Result</th><th>Summary</th></tr></thead>
            <tbody>
              {(data?.items ?? []).length === 0 ? <tr><td colSpan={6} className="text-center text-muted py-4">No audit events recorded.</td></tr> : (data?.items ?? []).map((a) => (
                <tr key={a.id}>
                  <td className="small text-nowrap">{formatUtc(a.timestampUtc)}</td>
                  <td className="mono small">{a.actorUsername ?? 'system'}</td>
                  <td><span className="badge text-bg-light border">{a.category}</span></td>
                  <td className="mono small">{a.action}</td>
                  <td><StatusBadge state={a.result} /></td>
                  <td className="small text-muted">{a.summary ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const SettingsPage: React.FC = () => {
  const { data } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<{
      database: string; readOnly: boolean; ingestionEnabled: boolean; simulatorsEnabled: boolean;
      realCommandsEnabled: boolean; commandTimeoutSeconds: number; maxFreshnessSeconds: number;
      allowPrivateDestinations: boolean; allowLoopbackDestinations: boolean;
      encryptionKeyConfigured: boolean; encryptionKeyId: string;
      maxPayloadBytes: number; maxMessagesPerExport: number;
      retentionPreview: { telemetryDays: number; messagesDays: number; logsDays: number; telemetryCount: number; messagesCount: number; logsCount: number };
      worker: { instanceId: string; queueDepth: number; queueCapacity: number };
    }>('/api/v1/settings'),
  });

  if (!data) return <div className="alert alert-light border">Loading system settings...</div>;

  return (
    <div>
      <h1 className="h4 fw-bold mb-3">System Settings &amp; Safety Flags</h1>
      <div className="row g-3">
        <div className="col-md-6">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Runtime &amp; Safety Configuration</span></div>
            <div className="panel-body small">
              <div className="d-flex justify-content-between py-1 border-bottom"><span>MongoDB Database</span><strong className="mono">{data.database}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Read-Only Mode</span><StatusBadge state={data.readOnly ? 'Warning' : 'Online'} label={data.readOnly ? 'Enabled (Protected)' : 'Disabled'} /></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>MQTT Ingestion</span><StatusBadge state={data.ingestionEnabled ? 'Online' : 'Unknown'} label={data.ingestionEnabled ? 'Enabled' : 'Disabled'} /></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Real Hardware Commands</span><StatusBadge state={data.realCommandsEnabled ? 'Fault' : 'Online'} label={data.realCommandsEnabled ? 'Armed' : 'Disabled (Safe)'} /></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Optional Simulators</span><StatusBadge state={data.simulatorsEnabled ? 'Warning' : 'Unknown'} label={data.simulatorsEnabled ? 'Enabled' : 'Hidden / Off'} /></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Credential Encryption Key</span><StatusBadge state={data.encryptionKeyConfigured ? 'Online' : 'Error'} label={data.encryptionKeyConfigured ? `Configured (${data.encryptionKeyId})` : 'Missing'} /></div>
              <div className="d-flex justify-content-between py-1"><span>Command Timeout</span><strong className="mono">{data.commandTimeoutSeconds}s</strong></div>
            </div>
          </div>
        </div>
        <div className="col-md-6">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Retention Preview &amp; Worker Health</span></div>
            <div className="panel-body small">
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Telemetry Records ({data.retentionPreview.telemetryDays}d target)</span><strong>{data.retentionPreview.telemetryCount}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>MQTT Message Records ({data.retentionPreview.messagesDays}d target)</span><strong>{data.retentionPreview.messagesCount}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Application Logs ({data.retentionPreview.logsDays}d target)</span><strong>{data.retentionPreview.logsCount}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Worker Instance</span><strong className="mono">{data.worker.instanceId}</strong></div>
              <div className="d-flex justify-content-between py-1"><span>Bounded Queue Depth</span><strong>{data.worker.queueDepth} / {data.worker.queueCapacity}</strong></div>
              <div className="alert alert-info py-2 mt-3 mb-0">Automatic history deletion is disabled. Configure explicit archives before trimming records.</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ProfilePage: React.FC = () => {
  const { user, refresh } = useAuth();
  const qc = useQueryClient();
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [msg, setMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const { data: sessions = [] } = useQuery({
    queryKey: ['my-sessions'],
    queryFn: () => api.get<{ id: string; isCurrent: boolean; ipAddress?: string; userAgent?: string; isRevoked: boolean; lastSeenAtUtc: string }[]>('/api/v1/auth/sessions'),
  });

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await api.post<{ message: string }>('/api/v1/auth/change-password', pw);
      setMsg({ type: 'success', text: res.message });
      setPw({ currentPassword: '', newPassword: '' });
      await refresh();
    } catch (ex) {
      setMsg({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const startMfa = async () => {
    try {
      const res = await api.post<{ secret: string; otpauthUri: string }>('/api/v1/auth/mfa/setup');
      setMfaSetup(res);
    } catch (ex) {
      setMsg({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const confirmMfa = async () => {
    try {
      const res = await api.post<{ message: string; recoveryCodes: string[] }>('/api/v1/auth/mfa/confirm', { code: mfaCode });
      setRecoveryCodes(res.recoveryCodes);
      setMfaSetup(null);
      setMsg({ type: 'success', text: res.message });
      await refresh();
    } catch (ex) {
      setMsg({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const revokeSession = async (id: string) => {
    await api.post(`/api/v1/auth/sessions/${id}/revoke`);
    await qc.invalidateQueries({ queryKey: ['my-sessions'] });
  };

  return (
    <div>
      <h1 className="h4 fw-bold mb-3">My Profile &amp; Security</h1>
      {msg && <div className={`alert alert-${msg.type} small py-2`}>{msg.text}</div>}

      <div className="row g-3">
        <div className="col-lg-6">
          <div className="panel mb-3">
            <div className="panel-header"><span className="fw-semibold">Account Details</span></div>
            <div className="panel-body small">
              <div><strong>Name:</strong> {user?.displayName}</div>
              <div><strong>Username:</strong> <span className="mono">{user?.username}</span></div>
              <div><strong>Email:</strong> {user?.email}</div>
              <div><strong>Roles:</strong> {user?.roles.map((r) => r.name).join(', ')}</div>
            </div>
          </div>

          <div className="panel mb-3">
            <div className="panel-header"><span className="fw-semibold">Change Password</span></div>
            <form onSubmit={changePassword} className="panel-body">
              <div className="mb-2">
                <label className="form-label small">Current Password</label>
                <input type="password" className="form-control form-control-sm" required value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
              </div>
              <div className="mb-2">
                <label className="form-label small">New Password</label>
                <input type="password" className="form-control form-control-sm" required value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
              </div>
              <button type="submit" className="btn btn-sm btn-accent">Update Password</button>
            </form>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="panel mb-3">
            <div className="panel-header">
              <span className="fw-semibold">Two-Factor Authentication (TOTP)</span>
              <StatusBadge state={user?.mfaEnabled ? 'Online' : 'Unknown'} label={user?.mfaEnabled ? 'Enabled' : 'Disabled'} />
            </div>
            <div className="panel-body small">
              {!user?.mfaEnabled && !mfaSetup && (
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={startMfa}>Set Up Authenticator App</button>
              )}
              {mfaSetup && (
                <div>
                  <p className="mb-1">Add this Base32 key to your authenticator app:</p>
                  <div className="p-2 bg-light border rounded mono mb-2">{mfaSetup.secret}</div>
                  <div className="input-group input-group-sm">
                    <input className="form-control mono" placeholder="6-digit code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} />
                    <button type="button" className="btn btn-accent" onClick={confirmMfa}>Verify &amp; Enable</button>
                  </div>
                </div>
              )}
              {recoveryCodes && (
                <div className="alert alert-warning mt-2 mb-0">
                  <strong>Recovery Codes (save now):</strong>
                  <div className="mono mt-1">{recoveryCodes.join('  ·  ')}</div>
                </div>
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-header"><span className="fw-semibold">Active &amp; Recent Sessions</span></div>
            <div className="table-responsive">
              <table className="table table-iot">
                <thead><tr><th>IP</th><th>Last Seen</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {sessions.slice(0, 8).map((s) => (
                    <tr key={s.id}>
                      <td className="mono small">{s.ipAddress ?? '—'} {s.isCurrent && <span className="badge text-bg-light border">Current</span>}</td>
                      <td className="small text-muted">{formatUtc(s.lastSeenAtUtc)}</td>
                      <td>{s.isRevoked ? <span className="status-badge status-unknown">Revoked</span> : <span className="status-badge status-online">Active</span>}</td>
                      <td className="text-end">
                        {!s.isRevoked && !s.isCurrent && (
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => revokeSession(s.id)}>Revoke</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const SimulatorsPage: React.FC = () => {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['simulators'],
    queryFn: () => api.get<{ enabled: boolean; devices: { id: string; deviceCode: string; name: string; scenario: string; isRunning: boolean; topicNamespace: string; lastPublishedUtc?: string }[] }>('/api/v1/simulators'),
  });

  if (!data?.enabled) {
    return (
      <div className="alert alert-secondary">
        The optional Simulation Lab is disabled (<span className="mono">Simulators__Enabled=false</span>). Real-only mode is active.
      </div>
    );
  }

  return (
    <div>
      <h1 className="h4 fw-bold mb-1">Optional Simulation Lab</h1>
      <p className="text-muted small">Virtual devices run over separate MQTT connections inside isolated <span className="mono">sim/*</span> topics. They never write directly into the dashboard.</p>
      <div className="panel">
        <div className="table-responsive">
          <table className="table table-iot">
            <thead><tr><th>Device</th><th>Namespace</th><th>Scenario</th><th>Status</th><th className="text-end">Action</th></tr></thead>
            <tbody>
              {data.devices.length === 0 ? <tr><td colSpan={5} className="text-center text-muted py-4">No virtual devices configured.</td></tr> : data.devices.map((s) => (
                <tr key={s.id}>
                  <td className="mono fw-semibold">{s.deviceCode}</td>
                  <td className="mono small">{s.topicNamespace}</td>
                  <td>{s.scenario}</td>
                  <td><StatusBadge state={s.isRunning ? 'Online' : 'Unknown'} label={s.isRunning ? 'Running' : 'Stopped'} /></td>
                  <td className="text-end">
                    <button type="button" className={`btn btn-sm ${s.isRunning ? 'btn-outline-danger' : 'btn-accent'}`} onClick={async () => {
                      await api.post(`/api/v1/simulators/${s.id}/${s.isRunning ? 'stop' : 'start'}`);
                      await qc.invalidateQueries({ queryKey: ['simulators'] });
                    }}>{s.isRunning ? 'Stop' : 'Start'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
