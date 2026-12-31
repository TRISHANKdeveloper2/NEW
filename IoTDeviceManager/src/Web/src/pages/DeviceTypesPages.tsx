import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { PageHeader, Pagination, SkeletonForm, SkeletonTable, useClientPagination } from '../components/UiPrimitives';

export interface DeviceTypeRow {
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

export const DeviceTypesListPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const canCreate = hasPerm('sites.Create') || hasPerm('devices.Create');
  const canEdit = hasPerm('sites.Edit') || hasPerm('devices.Edit');
  const canArchive = hasPerm('sites.Archive') || hasPerm('devices.Archive');

  const { data: types = [], isLoading } = useQuery({
    queryKey: ['device-types'],
    queryFn: () => api.get<DeviceTypeRow[]>('/api/v1/device-types'),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return types;
    return types.filter((t) => `${t.code} ${t.name} ${t.category}`.toLowerCase().includes(q));
  }, [types, search]);

  const pg = useClientPagination(filtered, 10);

  const archiveType = async (t: DeviceTypeRow) => {
    if (!window.confirm(`Archive custom device type '${t.name}'?`)) return;
    setBanner(null);
    try {
      await api.del(`/api/v1/device-types/${t.id}`);
      setBanner({ type: 'success', text: `Device type '${t.name}' archived.` });
      await qc.invalidateQueries({ queryKey: ['device-types'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  return (
    <div>
      <PageHeader
        title="Device Type Master"
        subtitle="Define dynamic device templates (units, default commands, JSON field mappings) used across the onboarding wizard."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Device Types' }]}
        actions={
          canCreate && (
            <Link to="/admin/device-types/new" className="btn btn-sm btn-accent">
              <i className="bi bi-plus-lg me-1" /> New Device Type
            </Link>
          )
        }
      />

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      <div className="panel mb-3">
        <div className="panel-body py-2">
          <input
            className="form-control form-control-sm"
            style={{ maxWidth: 380 }}
            placeholder="Search type code, name, or category..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); pg.setPage(1); }}
          />
        </div>
      </div>

      <div className="panel">
        {isLoading ? (
          <SkeletonTable rows={6} cols={5} />
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead>
                  <tr>
                    <th>Device Type</th>
                    <th>Category</th>
                    <th>Commands</th>
                    <th>Devices</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.length === 0 ? (
                    <tr><td colSpan={5} className="text-center text-muted py-5">No device types found.</td></tr>
                  ) : pg.pageItems.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <div className="fw-semibold">
                          {t.name}{' '}
                          {t.isBuiltIn ? <span className="badge text-bg-secondary ms-1">Built-in</span> : <span className="badge text-bg-light border ms-1">Custom</span>}
                        </div>
                        <div className="small text-muted mono">{t.code}</div>
                      </td>
                      <td><span className="badge text-bg-light border">{t.category}</span></td>
                      <td className="small">
                        {t.supportsCommands && t.defaultCommands.length > 0
                          ? t.defaultCommands.map((c) => <span key={c} className="badge text-bg-light border mono me-1">{c}</span>)
                          : <span className="text-muted">Read-only</span>}
                      </td>
                      <td><span className="badge text-bg-light border">{t.assignedDeviceCount ?? 0}</span></td>
                      <td className="text-end text-nowrap">
                        {canEdit && (
                          <Link to={`/admin/device-types/${t.id}/edit`} className="btn btn-sm btn-outline-primary me-1">
                            <i className="bi bi-pencil me-1" /> Edit
                          </Link>
                        )}
                        {canArchive && !t.isBuiltIn && (
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Archive ${t.name}`} onClick={() => archiveType(t)}>
                            <i className="bi bi-trash" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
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

export const DeviceTypeFormPage: React.FC = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [form, setForm] = useState({
    code: '',
    name: '',
    category: 'Sensor',
    description: '',
    supportsCommands: false,
    commandsText: 'START, STOP',
    unitsText: '{\n  "temperature": "°C"\n}',
    mappingsText: '{\n  "deviceId": "deviceId"\n}',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: existing, isLoading } = useQuery({
    queryKey: ['device-type', id],
    queryFn: () => api.get<DeviceTypeRow>(`/api/v1/device-types/${id}`),
    enabled: isEdit,
  });

  useEffect(() => {
    if (!existing) return;
    setForm({
      code: existing.code,
      name: existing.name,
      category: existing.category,
      description: existing.description ?? '',
      supportsCommands: existing.supportsCommands,
      commandsText: (existing.defaultCommands ?? []).join(', '),
      unitsText: JSON.stringify(existing.defaultUnits ?? {}, null, 2),
      mappingsText: JSON.stringify(existing.defaultMappings ?? {}, null, 2),
    });
  }, [existing]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let defaultUnits: Record<string, string> = {};
    let defaultMappings: Record<string, string> = {};
    try {
      defaultUnits = JSON.parse(form.unitsText || '{}') as Record<string, string>;
      defaultMappings = JSON.parse(form.mappingsText || '{}') as Record<string, string>;
    } catch {
      setError('Default Units and Default Mappings must be valid JSON objects.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code: form.code,
        name: form.name,
        category: form.category,
        description: form.description || null,
        supportsCommands: form.supportsCommands,
        defaultCommands: form.supportsCommands
          ? form.commandsText.split(',').map((s) => s.trim()).filter(Boolean)
          : [],
        defaultUnits,
        defaultMappings,
      };
      if (isEdit) {
        await api.put(`/api/v1/device-types/${id}`, payload);
      } else {
        await api.post('/api/v1/device-types', payload);
      }
      await qc.invalidateQueries({ queryKey: ['device-types'] });
      navigate('/admin/device-types');
    } catch (ex) {
      setError((ex as ApiError).detail);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={isEdit ? 'Edit Device Type' : 'New Dynamic Device Type'}
        subtitle="Configure reusable defaults that auto-fill when onboarding devices of this type."
        breadcrumbs={[
          { label: 'Dashboard', to: '/' },
          { label: 'Device Types', to: '/admin/device-types' },
          { label: isEdit ? 'Edit' : 'New' },
        ]}
        backTo="/admin/device-types"
        backLabel="Back to Device Types"
      />

      {error && <div className="alert alert-danger small py-2">{error}</div>}

      {isEdit && isLoading ? (
        <SkeletonForm fields={6} />
      ) : (
        <form onSubmit={handleSubmit} className="panel" style={{ maxWidth: 880 }}>
          <div className="panel-header"><span className="fw-semibold">Template Definition</span></div>
          <div className="panel-body">
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Type Code *</label>
                <input className="form-control mono" required disabled={isEdit} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="SOLAR_INVERTER" />
              </div>
              <div className="col-md-5">
                <label className="form-label small fw-semibold">Display Name *</label>
                <input className="form-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Solar String Inverter" />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Category</label>
                <select className="form-select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  <option value="Sensor">Sensor</option>
                  <option value="Actuator">Actuator</option>
                  <option value="Meter">Meter</option>
                  <option value="Relay">Relay</option>
                  <option value="Custom">Custom</option>
                </select>
              </div>
              <div className="col-12">
                <label className="form-label small fw-semibold">Description</label>
                <input className="form-control" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div className="col-12">
                <div className="form-check form-switch">
                  <input id="dt-cmd" type="checkbox" className="form-check-input" checked={form.supportsCommands} onChange={(e) => setForm({ ...form, supportsCommands: e.target.checked })} />
                  <label htmlFor="dt-cmd" className="form-check-label small fw-semibold">Supports Actuation Commands</label>
                </div>
              </div>
              {form.supportsCommands && (
                <div className="col-12">
                  <label className="form-label small fw-semibold">Default Permitted Commands (comma-separated)</label>
                  <input className="form-control mono" value={form.commandsText} onChange={(e) => setForm({ ...form, commandsText: e.target.value })} placeholder="START, STOP, RESET_FAULT" />
                </div>
              )}
              <div className="col-md-6">
                <label className="form-label small fw-semibold">Default Units (JSON)</label>
                <textarea rows={6} className="form-control form-control-sm mono" value={form.unitsText} onChange={(e) => setForm({ ...form, unitsText: e.target.value })} />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold">Default Field Mappings (JSON)</label>
                <textarea rows={6} className="form-control form-control-sm mono" value={form.mappingsText} onChange={(e) => setForm({ ...form, mappingsText: e.target.value })} />
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4 pt-3 border-top">
              <Link to="/admin/device-types" className="btn btn-light">Cancel</Link>
              <button type="submit" className="btn btn-accent" disabled={saving}>
                {saving && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                {isEdit ? 'Save Device Type' : 'Create Device Type'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
