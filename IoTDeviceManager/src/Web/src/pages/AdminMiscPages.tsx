import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatUtc } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';
import { PageHeader, Pagination, SkeletonForm, SkeletonTable } from '../components/UiPrimitives';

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

interface SiteRow {
  id: string;
  code: string;
  name: string;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  description?: string | null;
  timeZoneId: string;
  isActive: boolean;
  deviceCount?: number;
  brokerCount?: number;
}

const emptySiteForm = {
  code: '',
  name: '',
  location: '',
  latitude: '',
  longitude: '',
  description: '',
  timeZoneId: 'UTC',
};

export const SitesPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [form, setForm] = useState({ ...emptySiteForm });
  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [showTypeForm, setShowTypeForm] = useState(false);
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [typeForm, setTypeForm] = useState({ ...emptyTypeForm });
  const [savingType, setSavingType] = useState(false);

  const { data: sites = [] } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<SiteRow[]>('/api/v1/sites'),
  });
  const { data: types = [] } = useQuery({
    queryKey: ['device-types'],
    queryFn: () => api.get<DeviceTypeRow[]>('/api/v1/device-types'),
  });

  const canManageTypes = hasPerm('sites.Create') || hasPerm('devices.Create') || hasPerm('sites.Edit') || hasPerm('devices.Edit');
  const canArchiveTypes = hasPerm('sites.Archive') || hasPerm('devices.Archive');

  const fillGpsLocation = () => {
    if (!navigator.geolocation) {
      setErr('Geolocation is not supported by your browser.');
      return;
    }
    setErr(null);
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({
          ...f,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        }));
        setMsg('GPS coordinates filled from your device.');
        setGpsLoading(false);
      },
      (geoErr) => {
        setErr(`Could not read GPS location: ${geoErr.message}`);
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const openEditSite = (s: SiteRow) => {
    setEditingSiteId(s.id);
    setForm({
      code: s.code,
      name: s.name,
      location: s.location ?? '',
      latitude: s.latitude != null ? String(s.latitude) : '',
      longitude: s.longitude != null ? String(s.longitude) : '',
      description: s.description ?? '',
      timeZoneId: s.timeZoneId || 'UTC',
    });
    setErr(null);
    setMsg(null);
  };

  const cancelSiteEdit = () => {
    setEditingSiteId(null);
    setForm({ ...emptySiteForm });
  };

  const saveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);

    const hasLat = form.latitude.trim() !== '';
    const hasLng = form.longitude.trim() !== '';
    if (hasLat !== hasLng) {
      setErr('Provide both Latitude and Longitude together, or leave both blank.');
      return;
    }
    const latitude = hasLat ? Number(form.latitude) : null;
    const longitude = hasLng ? Number(form.longitude) : null;
    if (latitude !== null && (Number.isNaN(latitude) || latitude < -90 || latitude > 90)) {
      setErr('Latitude must be a number between -90 and 90.');
      return;
    }
    if (longitude !== null && (Number.isNaN(longitude) || longitude < -180 || longitude > 180)) {
      setErr('Longitude must be a number between -180 and 180.');
      return;
    }

    const payload = {
      code: form.code.trim(),
      name: form.name.trim(),
      location: form.location.trim() || null,
      latitude,
      longitude,
      description: form.description.trim() || null,
      timeZoneId: form.timeZoneId.trim() || 'UTC',
      isActive: true,
    };

    try {
      if (editingSiteId) {
        await api.put(`/api/v1/sites/${editingSiteId}`, payload);
        setMsg(`Site '${payload.name}' updated.`);
      } else {
        await api.post('/api/v1/sites', payload);
        setMsg(`Site '${payload.name}' added.`);
      }
      setEditingSiteId(null);
      setForm({ ...emptySiteForm });
      await qc.invalidateQueries({ queryKey: ['sites'] });
    } catch (ex) {
      setErr((ex as ApiError).detail);
    }
  };

  const deleteSite = async (s: SiteRow) => {
    if (!window.confirm(`Delete site '${s.name}' (${s.code})?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await api.del(`/api/v1/sites/${s.id}`);
      if (editingSiteId === s.id) cancelSiteEdit();
      setMsg(`Site '${s.name}' deleted.`);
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
              <table className="table table-iot table-hover">
                <thead><tr><th>Site</th><th>Location &amp; GPS</th><th className="text-end">Actions</th></tr></thead>
                <tbody>
                  {sites.length === 0 ? <tr><td colSpan={3} className="text-center text-muted py-3">No sites created yet.</td></tr> : sites.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <div className="fw-semibold">{s.name}</div>
                        <div className="small text-muted mono">{s.code} · {s.timeZoneId}</div>
                        {(s.deviceCount ?? 0) + (s.brokerCount ?? 0) > 0 && (
                          <div className="small text-muted">{s.deviceCount ?? 0} dev · {s.brokerCount ?? 0} brk</div>
                        )}
                      </td>
                      <td className="small">
                        <div>{s.location || <span className="text-muted">—</span>}</div>
                        {s.latitude != null && s.longitude != null && (
                          <a
                            href={`https://www.google.com/maps?q=${s.latitude},${s.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="mono text-decoration-none d-inline-flex align-items-center gap-1 mt-1"
                            style={{ fontSize: '0.75rem' }}
                          >
                            <i className="bi bi-geo-alt-fill text-danger" />
                            {s.latitude.toFixed(5)}, {s.longitude.toFixed(5)}
                          </a>
                        )}
                      </td>
                      <td className="text-end text-nowrap">
                        {hasPerm('sites.Edit') && (
                          <button type="button" className="btn btn-sm btn-outline-primary me-1" aria-label={`Edit site ${s.name}`} onClick={() => openEditSite(s)}>
                            Edit
                          </button>
                        )}
                        {hasPerm('sites.Archive') && (
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Delete site ${s.name}`} title={`Delete ${s.name}`} onClick={() => deleteSite(s)}>
                            <i className="bi bi-trash" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {(hasPerm('sites.Create') || (editingSiteId && hasPerm('sites.Edit'))) && (
            <div className="panel">
              <div className="panel-header">
                <span className="fw-semibold">{editingSiteId ? `Edit Site (${form.code})` : 'Add Site'}</span>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={fillGpsLocation} disabled={gpsLoading}>
                  <i className="bi bi-crosshair me-1" /> {gpsLoading ? 'Locating...' : 'Use GPS'}
                </button>
              </div>
              <form onSubmit={saveSite} className="panel-body">
                <div className="row g-2">
                  <div className="col-md-5">
                    <label className="form-label small fw-semibold mb-1">Code *</label>
                    <input className="form-control form-control-sm mono" required disabled={!!editingSiteId} placeholder="FARM_A" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
                  </div>
                  <div className="col-md-7">
                    <label className="form-label small fw-semibold mb-1">Name *</label>
                    <input className="form-control form-control-sm" required placeholder="Farm A" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </div>
                  <div className="col-md-7">
                    <label className="form-label small mb-1">Location / Address</label>
                    <input className="form-control form-control-sm" placeholder="Village / Area name" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
                  </div>
                  <div className="col-md-5">
                    <label className="form-label small mb-1">Timezone</label>
                    <input className="form-control form-control-sm mono" placeholder="Asia/Kolkata" value={form.timeZoneId} onChange={(e) => setForm({ ...form, timeZoneId: e.target.value })} />
                  </div>
                  <div className="col-6">
                    <label className="form-label small mb-1">Latitude</label>
                    <input type="number" step="any" min={-90} max={90} className="form-control form-control-sm mono" placeholder="23.0225" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} />
                  </div>
                  <div className="col-6">
                    <label className="form-label small mb-1">Longitude</label>
                    <input type="number" step="any" min={-180} max={180} className="form-control form-control-sm mono" placeholder="72.5714" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} />
                  </div>
                </div>
                <div className="d-flex justify-content-end gap-2 mt-3">
                  {editingSiteId && (
                    <button type="button" className="btn btn-sm btn-light" onClick={cancelSiteEdit}>Cancel</button>
                  )}
                  <button type="submit" className="btn btn-sm btn-accent">
                    {editingSiteId ? 'Save Changes' : 'Add Site'}
                  </button>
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
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const { data, isLoading } = useQuery({
    queryKey: ['audit', cat, page, pageSize],
    queryFn: () =>
      api.get<{ total: number; items: { id: string; timestampUtc: string; actorUsername?: string; category: string; action: string; result: string; summary?: string }[] }>(
        `/api/v1/audit?page=${page}&pageSize=${pageSize}${cat ? `&category=${encodeURIComponent(cat)}` : ''}`,
      ),
  });

  return (
    <div>
      <PageHeader
        title="Audit & Diagnostics"
        subtitle="Security, role, login, broker, and command audit trail (secrets redacted)."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Audit & Diagnostics' }]}
        actions={
          <select className="form-select form-select-sm" style={{ width: 190 }} value={cat} onChange={(e) => { setCat(e.target.value); setPage(1); }}>
            <option value="">All Categories</option>
            <option value="Auth">Auth</option>
            <option value="Users">Users</option>
            <option value="Roles">Roles</option>
            <option value="Brokers">Brokers</option>
            <option value="Devices">Devices</option>
            <option value="Commands">Commands</option>
            <option value="MqttConsole">MQTT Console</option>
          </select>
        }
      />
      <div className="panel">
        {isLoading ? (
          <SkeletonTable rows={8} cols={6} />
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead><tr><th>UTC Time</th><th>Actor</th><th>Category</th><th>Action</th><th>Result</th><th>Summary</th></tr></thead>
                <tbody>
                  {(data?.items ?? []).length === 0 ? <tr><td colSpan={6} className="text-center text-muted py-5">No audit events recorded.</td></tr> : (data?.items ?? []).map((a) => (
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
            <Pagination
              page={page}
              pageSize={pageSize}
              total={data?.total ?? 0}
              onPageChange={setPage}
              onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            />
          </>
        )}
      </div>
    </div>
  );
};

interface CustomSettingRow {
  key: string;
  value: string;
  category: string;
  description?: string | null;
  updatedAtUtc?: string;
  updatedByUsername?: string | null;
}

interface SettingsDto {
  database: string;
  canEdit: boolean;
  readOnly: boolean;
  ingestionEnabled: boolean;
  simulatorsEnabled: boolean;
  realCommandsEnabled: boolean;
  commandTimeoutSeconds: number;
  maxFreshnessSeconds: number;
  allowPrivateDestinations: boolean;
  allowLoopbackDestinations: boolean;
  encryptionKeyConfigured: boolean;
  encryptionKeyId: string;
  maxPayloadBytes: number;
  maxMessagesPerExport: number;
  customSettings: CustomSettingRow[];
  updatedAtUtc?: string | null;
  updatedByUsername?: string | null;
  retentionPreview: {
    telemetryDays: number;
    messagesDays: number;
    logsDays: number;
    telemetryCount: number;
    messagesCount: number;
    logsCount: number;
  };
  worker: { instanceId: string; queueDepth: number; queueCapacity: number };
}

export const SettingsPage: React.FC = () => {
  const { refresh: refreshAuth } = useAuth();
  const qc = useQueryClient();
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'warning'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmArmReal, setConfirmArmReal] = useState(false);

  const [draft, setDraft] = useState({
    readOnly: false,
    ingestionEnabled: true,
    simulatorsEnabled: false,
    realCommandsEnabled: false,
    commandTimeoutSeconds: 30,
    maxFreshnessSeconds: 120,
    maxPayloadBytes: 65536,
    maxMessagesPerExport: 50000,
    telemetryDaysPreview: 90,
    messagesDaysPreview: 30,
    logsDaysPreview: 30,
  });

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [editingCustomKey, setEditingCustomKey] = useState<string | null>(null);
  const [customForm, setCustomForm] = useState({ key: '', value: '', category: 'General', description: '' });

  const { data } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<SettingsDto>('/api/v1/settings'),
  });

  if (!data) return <SkeletonForm fields={8} />;

  const startEdit = () => {
    setDraft({
      readOnly: data.readOnly,
      ingestionEnabled: data.ingestionEnabled,
      simulatorsEnabled: data.simulatorsEnabled,
      realCommandsEnabled: data.realCommandsEnabled,
      commandTimeoutSeconds: data.commandTimeoutSeconds,
      maxFreshnessSeconds: data.maxFreshnessSeconds,
      maxPayloadBytes: data.maxPayloadBytes,
      maxMessagesPerExport: data.maxMessagesPerExport,
      telemetryDaysPreview: data.retentionPreview.telemetryDays,
      messagesDaysPreview: data.retentionPreview.messagesDays,
      logsDaysPreview: data.retentionPreview.logsDays,
    });
    setConfirmArmReal(false);
    setBanner(null);
    setEditing(true);
  };

  const armingRealCommands = !data.realCommandsEnabled && draft.realCommandsEnabled;

  const saveRuntime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (armingRealCommands && !confirmArmReal) {
      setBanner({ type: 'warning', text: 'Please check the safety confirmation box before enabling Real Hardware Commands.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const res = await api.put<{ message: string }>('/api/v1/settings', {
        ...draft,
        confirmEnableRealCommands: confirmArmReal,
      });
      setEditing(false);
      setBanner({ type: 'success', text: res.message });
      await qc.invalidateQueries({ queryKey: ['settings'] });
      await refreshAuth();
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSaving(false);
    }
  };

  const openNewCustom = () => {
    setEditingCustomKey(null);
    setCustomForm({ key: '', value: '', category: 'General', description: '' });
    setBanner(null);
    setShowCustomForm(true);
  };

  const openEditCustom = (c: CustomSettingRow) => {
    setEditingCustomKey(c.key);
    setCustomForm({ key: c.key, value: c.value, category: c.category || 'General', description: c.description ?? '' });
    setBanner(null);
    setShowCustomForm(true);
  };

  const saveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      if (editingCustomKey) {
        const res = await api.put<{ message: string }>(`/api/v1/settings/custom/${encodeURIComponent(editingCustomKey)}`, customForm);
        setBanner({ type: 'success', text: res.message });
      } else {
        const res = await api.post<{ message: string }>('/api/v1/settings/custom', customForm);
        setBanner({ type: 'success', text: res.message });
      }
      setShowCustomForm(false);
      setEditingCustomKey(null);
      await qc.invalidateQueries({ queryKey: ['settings'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  const deleteCustom = async (key: string) => {
    if (!window.confirm(`Delete custom setting '${key}'?`)) return;
    setBanner(null);
    try {
      const res = await api.del<{ message: string }>(`/api/v1/settings/custom/${encodeURIComponent(key)}`);
      setBanner({ type: 'success', text: res.message });
      await qc.invalidateQueries({ queryKey: ['settings'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0">System Settings &amp; Safety Flags</h1>
          <small className="text-muted">
            {data.canEdit
              ? 'Super Admin mode: changes save durably in MongoDB and apply immediately without restarting.'
              : 'Read-only view. Only a Super Admin can modify runtime settings.'}
          </small>
        </div>
        {data.canEdit && !editing && (
          <button type="button" className="btn btn-sm btn-accent" onClick={startEdit}>
            <i className="bi bi-pencil-square me-1" /> Edit Runtime Settings
          </button>
        )}
      </div>

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      <div className="row g-3 mb-3">
        <div className="col-lg-6">
          <div className="panel h-100">
            <div className="panel-header">
              <span className="fw-semibold">Runtime &amp; Safety Configuration</span>
              <span className={`badge ${data.canEdit ? 'text-bg-success-subtle text-success border' : 'text-bg-light border'}`}>
                {data.canEdit ? 'Super Admin Editable' : 'Read-Only'}
              </span>
            </div>
            {editing ? (
              <form onSubmit={saveRuntime} className="panel-body small">
                <div className="d-flex justify-content-between align-items-center py-2 border-bottom">
                  <span>MongoDB Database</span>
                  <strong className="mono">{data.database}</strong>
                </div>
                <div className="form-check form-switch py-2 border-bottom d-flex justify-content-between align-items-center ps-0">
                  <label htmlFor="st-ro" className="mb-0">Read-Only Mode</label>
                  <input id="st-ro" type="checkbox" className="form-check-input ms-0" checked={draft.readOnly} onChange={(e) => setDraft({ ...draft, readOnly: e.target.checked })} />
                </div>
                <div className="form-check form-switch py-2 border-bottom d-flex justify-content-between align-items-center ps-0">
                  <label htmlFor="st-ing" className="mb-0">MQTT Ingestion</label>
                  <input id="st-ing" type="checkbox" className="form-check-input ms-0" checked={draft.ingestionEnabled} onChange={(e) => setDraft({ ...draft, ingestionEnabled: e.target.checked })} />
                </div>
                <div className="form-check form-switch py-2 border-bottom d-flex justify-content-between align-items-center ps-0">
                  <label htmlFor="st-sim" className="mb-0">Optional Simulators (Virtual Bench)</label>
                  <input id="st-sim" type="checkbox" className="form-check-input ms-0" checked={draft.simulatorsEnabled} onChange={(e) => setDraft({ ...draft, simulatorsEnabled: e.target.checked })} />
                </div>
                <div className="form-check form-switch py-2 border-bottom d-flex justify-content-between align-items-center ps-0">
                  <label htmlFor="st-real" className="mb-0 fw-semibold text-danger">Real Hardware Commands</label>
                  <input id="st-real" type="checkbox" className="form-check-input ms-0" checked={draft.realCommandsEnabled} onChange={(e) => setDraft({ ...draft, realCommandsEnabled: e.target.checked })} />
                </div>
                {armingRealCommands && (
                  <div className="alert alert-danger py-2 mt-2 mb-2">
                    <div className="form-check mb-0">
                      <input id="st-real-confirm" type="checkbox" className="form-check-input" checked={confirmArmReal} onChange={(e) => setConfirmArmReal(e.target.checked)} />
                      <label htmlFor="st-real-confirm" className="form-check-label">
                        I confirm private TLS broker ACLs, physical interlocks, and emergency stops are verified before arming real hardware commands.
                      </label>
                    </div>
                  </div>
                )}
                <div className="row g-2 mt-2">
                  <div className="col-6">
                    <label className="form-label mb-0">Command Timeout (s)</label>
                    <input type="number" min={5} max={300} className="form-control form-control-sm mono" value={draft.commandTimeoutSeconds} onChange={(e) => setDraft({ ...draft, commandTimeoutSeconds: Number(e.target.value) })} />
                  </div>
                  <div className="col-6">
                    <label className="form-label mb-0">Max Freshness (s)</label>
                    <input type="number" min={15} max={3600} className="form-control form-control-sm mono" value={draft.maxFreshnessSeconds} onChange={(e) => setDraft({ ...draft, maxFreshnessSeconds: Number(e.target.value) })} />
                  </div>
                  <div className="col-6">
                    <label className="form-label mb-0">Max Payload Bytes</label>
                    <input type="number" min={1024} max={1048576} className="form-control form-control-sm mono" value={draft.maxPayloadBytes} onChange={(e) => setDraft({ ...draft, maxPayloadBytes: Number(e.target.value) })} />
                  </div>
                  <div className="col-6">
                    <label className="form-label mb-0">Max Export Rows</label>
                    <input type="number" min={100} max={100000} className="form-control form-control-sm mono" value={draft.maxMessagesPerExport} onChange={(e) => setDraft({ ...draft, maxMessagesPerExport: Number(e.target.value) })} />
                  </div>
                </div>
                <div className="d-flex justify-content-end gap-2 mt-3">
                  <button type="button" className="btn btn-sm btn-light" onClick={() => setEditing(false)}>Cancel</button>
                  <button type="submit" className="btn btn-sm btn-accent" disabled={saving}>
                    {saving ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="panel-body small">
                <div className="d-flex justify-content-between py-1 border-bottom"><span>MongoDB Database</span><strong className="mono">{data.database}</strong></div>
                <div className="d-flex justify-content-between py-1 border-bottom"><span>Read-Only Mode</span><StatusBadge state={data.readOnly ? 'Warning' : 'Online'} label={data.readOnly ? 'Enabled (Protected)' : 'Disabled'} /></div>
                <div className="d-flex justify-content-between py-1 border-bottom"><span>MQTT Ingestion</span><StatusBadge state={data.ingestionEnabled ? 'Online' : 'Unknown'} label={data.ingestionEnabled ? 'Enabled' : 'Disabled'} /></div>
                <div className="d-flex justify-content-between py-1 border-bottom"><span>Real Hardware Commands</span><StatusBadge state={data.realCommandsEnabled ? 'Fault' : 'Online'} label={data.realCommandsEnabled ? 'Armed' : 'Disabled (Safe)'} /></div>
                <div className="d-flex justify-content-between py-1 border-bottom"><span>Optional Simulators</span><StatusBadge state={data.simulatorsEnabled ? 'Warning' : 'Unknown'} label={data.simulatorsEnabled ? 'Enabled' : 'Hidden / Off'} /></div>
                <div className="d-flex justify-content-between py-1 border-bottom"><span>Credential Encryption Key</span><StatusBadge state={data.encryptionKeyConfigured ? 'Online' : 'Error'} label={data.encryptionKeyConfigured ? `Configured (${data.encryptionKeyId})` : 'Missing'} /></div>
                <div className="d-flex justify-content-between py-1 border-bottom"><span>Command Timeout</span><strong className="mono">{data.commandTimeoutSeconds}s</strong></div>
                <div className="d-flex justify-content-between py-1"><span>Max Freshness</span><strong className="mono">{data.maxFreshnessSeconds}s</strong></div>
                {data.updatedAtUtc && (
                  <div className="text-muted mt-2" style={{ fontSize: '0.72rem' }}>
                    Last updated by <strong>{data.updatedByUsername ?? 'Super Admin'}</strong> on {formatUtc(data.updatedAtUtc)}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="col-lg-6">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Retention Preview &amp; Worker Health</span></div>
            <div className="panel-body small">
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Telemetry Records ({data.retentionPreview.telemetryDays}d target)</span><strong>{data.retentionPreview.telemetryCount}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>MQTT Message Records ({data.retentionPreview.messagesDays}d target)</span><strong>{data.retentionPreview.messagesCount}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Application Logs ({data.retentionPreview.logsDays}d target)</span><strong>{data.retentionPreview.logsCount}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Worker Instance</span><strong className="mono">{data.worker.instanceId}</strong></div>
              <div className="d-flex justify-content-between py-1 border-bottom"><span>Bounded Queue Depth</span><strong>{data.worker.queueDepth} / {data.worker.queueCapacity}</strong></div>
              <div className="d-flex justify-content-between py-1"><span>Max Payload / Export</span><strong className="mono">{data.maxPayloadBytes} B / {data.maxMessagesPerExport} rows</strong></div>
              <div className="alert alert-info py-2 mt-3 mb-0">Automatic history deletion is disabled. Configure explicit archives before trimming records.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Super Admin Custom Settings */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <span className="fw-semibold">Custom Application Settings ({data.customSettings?.length ?? 0})</span>
            <div className="small text-muted">Store non-secret key/value configuration (never passwords, tokens, or connection strings).</div>
          </div>
          {data.canEdit && (
            <button type="button" className="btn btn-sm btn-accent" onClick={openNewCustom}>
              <i className="bi bi-plus-lg me-1" /> Add Setting
            </button>
          )}
        </div>

        {showCustomForm && (
          <form onSubmit={saveCustom} className="panel-body border-bottom bg-light">
            <div className="row g-2 align-items-end">
              <div className="col-md-3">
                <label className="form-label small fw-semibold mb-1">Key *</label>
                <input className="form-control form-control-sm mono" required disabled={!!editingCustomKey} placeholder="SITE_SUPPORT_PHONE" value={customForm.key} onChange={(e) => setCustomForm({ ...customForm, key: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold mb-1">Value *</label>
                <input className="form-control form-control-sm mono" required placeholder="+91-9876543210" value={customForm.value} onChange={(e) => setCustomForm({ ...customForm, value: e.target.value })} />
              </div>
              <div className="col-md-2">
                <label className="form-label small mb-1">Category</label>
                <input className="form-control form-control-sm" placeholder="General" value={customForm.category} onChange={(e) => setCustomForm({ ...customForm, category: e.target.value })} />
              </div>
              <div className="col-md-2">
                <label className="form-label small mb-1">Description</label>
                <input className="form-control form-control-sm" placeholder="Optional note" value={customForm.description} onChange={(e) => setCustomForm({ ...customForm, description: e.target.value })} />
              </div>
              <div className="col-md-2 d-flex gap-1">
                <button type="submit" className="btn btn-sm btn-accent w-100">{editingCustomKey ? 'Update' : 'Add'}</button>
                <button type="button" className="btn btn-sm btn-light" onClick={() => setShowCustomForm(false)}>×</button>
              </div>
            </div>
          </form>
        )}

        <div className="table-responsive">
          <table className="table table-iot table-hover">
            <thead>
              <tr><th>Key</th><th>Value</th><th>Category</th><th>Description</th><th className="text-end">Actions</th></tr>
            </thead>
            <tbody>
              {(data.customSettings ?? []).length === 0 ? (
                <tr><td colSpan={5} className="text-center text-muted py-3">No custom settings added yet.</td></tr>
              ) : (
                data.customSettings.map((c) => (
                  <tr key={c.key}>
                    <td className="mono fw-semibold">{c.key}</td>
                    <td className="mono small">{c.value}</td>
                    <td><span className="badge text-bg-light border">{c.category}</span></td>
                    <td className="small text-muted">{c.description ?? '—'}</td>
                    <td className="text-end text-nowrap">
                      {data.canEdit && (
                        <>
                          <button type="button" className="btn btn-sm btn-outline-primary me-1" aria-label={`Edit setting ${c.key}`} onClick={() => openEditCustom(c)}>Edit</button>
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Delete setting ${c.key}`} onClick={() => deleteCustom(c.key)}>
                            <i className="bi bi-trash" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const ProfilePage: React.FC = () => {
  const { user, refresh, preferences } = useAuth();
  const qc = useQueryClient();
  const [profile, setProfile] = useState({ displayName: '', email: '', phone: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [savingPw, setSavingPw] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  useEffect(() => {
    if (!user) return;
    setProfile({
      displayName: user.displayName ?? '',
      email: user.email ?? '',
      phone: user.phone ?? '',
    });
  }, [user]);

  const { data: sessions = [], isLoading: sessionsLoading } = useQuery({
    queryKey: ['my-sessions'],
    queryFn: () => api.get<{ id: string; isCurrent: boolean; ipAddress?: string; userAgent?: string; isRevoked: boolean; lastSeenAtUtc: string }[]>('/api/v1/auth/sessions'),
  });

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setSavingProfile(true);
    try {
      const res = await api.put<{ message: string }>('/api/v1/auth/profile', {
        displayName: profile.displayName,
        email: profile.email,
        phone: profile.phone || null,
      });
      setMsg({ type: 'success', text: res.message || 'Profile updated.' });
      await refresh();
    } catch (ex) {
      setMsg({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setSavingPw(true);
    try {
      const res = await api.post<{ message: string }>('/api/v1/auth/change-password', pw);
      setMsg({ type: 'success', text: res.message });
      setPw({ currentPassword: '', newPassword: '' });
      await refresh();
    } catch (ex) {
      setMsg({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSavingPw(false);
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
      <PageHeader
        title="My Profile & Security"
        subtitle="Update your display name, email, and phone (username is permanent). Manage password, MFA, sessions, and theme."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'My Profile' }]}
        actions={
          <Link to="/appearance" className="btn btn-sm btn-outline-secondary">
            <i className="bi bi-palette me-1" /> Theme: {preferences.themeId}
          </Link>
        }
      />
      {msg && <div className={`alert alert-${msg.type} small py-2`}>{msg.text}</div>}

      <div className="row g-3">
        <div className="col-lg-6">
          <div className="panel mb-3">
            <div className="panel-header">
              <span className="fw-semibold">Edit Account Details</span>
              <span className="badge text-bg-light border">{user?.roles.map((r) => r.name).join(', ')}</span>
            </div>
            <form onSubmit={saveProfile} className="panel-body">
              <div className="mb-3">
                <label className="form-label small fw-semibold">Username (Read-Only)</label>
                <input className="form-control mono" value={user?.username ?? ''} disabled readOnly />
                <div className="form-text small">Your sign-in username cannot be modified.</div>
              </div>
              <div className="mb-3">
                <label className="form-label small fw-semibold">Display Name *</label>
                <input
                  className="form-control"
                  required
                  value={profile.displayName}
                  onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                />
              </div>
              <div className="mb-3">
                <label className="form-label small fw-semibold">Email Address *</label>
                <input
                  type="email"
                  className="form-control"
                  required
                  value={profile.email}
                  onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                />
              </div>
              <div className="mb-3">
                <label className="form-label small fw-semibold">Phone (optional)</label>
                <input
                  className="form-control"
                  value={profile.phone}
                  onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                  placeholder="+91 ..."
                />
              </div>
              <button type="submit" className="btn btn-sm btn-accent" disabled={savingProfile}>
                {savingProfile && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                Save Profile Changes
              </button>
            </form>
          </div>

          <div className="panel mb-3">
            <div className="panel-header"><span className="fw-semibold">Change Password</span></div>
            <form onSubmit={changePassword} className="panel-body">
              <div className="mb-2">
                <label className="form-label small fw-semibold">Current Password</label>
                <input type="password" className="form-control form-control-sm" required value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
              </div>
              <div className="mb-3">
                <label className="form-label small fw-semibold">New Password</label>
                <input type="password" className="form-control form-control-sm" required value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
              </div>
              <button type="submit" className="btn btn-sm btn-accent" disabled={savingPw}>
                {savingPw && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                Update Password
              </button>
            </form>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="panel mb-3">
            <div className="panel-header">
              <span className="fw-semibold">Personal Theme &amp; Display</span>
              <Link to="/appearance" className="btn btn-sm btn-accent">Open Theme Studio</Link>
            </div>
            <div className="panel-body small d-flex justify-content-between align-items-center">
              <div>
                <div><strong>Active Theme:</strong> <span className="mono">{preferences.themeId}</span></div>
                <div className="text-muted">Mode: {preferences.mode} · Density: {preferences.density} · Radius: {preferences.borderRadius}px</div>
              </div>
              <i className="bi bi-palette fs-3" style={{ color: 'var(--iot-accent)' }} />
            </div>
          </div>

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
            {sessionsLoading ? (
              <SkeletonTable rows={4} cols={4} />
            ) : (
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
            )}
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
