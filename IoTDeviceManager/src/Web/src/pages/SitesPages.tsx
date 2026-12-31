import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { PageHeader, Pagination, SkeletonForm, SkeletonTable, useClientPagination } from '../components/UiPrimitives';

export interface SiteRow {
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

export const SitesListPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const { data: sites = [], isLoading } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<SiteRow[]>('/api/v1/sites'),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter((s) => `${s.code} ${s.name} ${s.location ?? ''}`.toLowerCase().includes(q));
  }, [sites, search]);

  const pg = useClientPagination(filtered, 10);

  const deleteSite = async (s: SiteRow) => {
    if (!window.confirm(`Delete site '${s.name}' (${s.code})? Active devices or brokers must be reassigned first.`)) return;
    setBanner(null);
    try {
      await api.del(`/api/v1/sites/${s.id}`);
      setBanner({ type: 'success', text: `Site '${s.name}' deleted.` });
      await qc.invalidateQueries({ queryKey: ['sites'] });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    }
  };

  return (
    <div>
      <PageHeader
        title="Site Master"
        subtitle="Manage physical plant locations, GPS coordinates, and timezones separately from device types."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Site Master' }]}
        actions={
          hasPerm('sites.Create') && (
            <Link to="/admin/sites/new" className="btn btn-sm btn-accent">
              <i className="bi bi-plus-lg me-1" /> Add Site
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
            placeholder="Search site code, name, or location..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); pg.setPage(1); }}
          />
        </div>
      </div>

      <div className="panel">
        {isLoading ? (
          <SkeletonTable rows={5} cols={6} />
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead>
                  <tr>
                    <th>Site</th>
                    <th>Location &amp; GPS</th>
                    <th>Timezone</th>
                    <th>Devices</th>
                    <th>Brokers</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.length === 0 ? (
                    <tr><td colSpan={6} className="text-center text-muted py-5">No sites found. Click <strong>Add Site</strong> to create one.</td></tr>
                  ) : pg.pageItems.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <div className="fw-semibold">{s.name}</div>
                        <div className="small text-muted mono">{s.code}</div>
                      </td>
                      <td className="small">
                        <div>{s.location || '—'}</div>
                        {s.latitude != null && s.longitude != null && (
                          <a
                            href={`https://maps.google.com/?q=${s.latitude},${s.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-decoration-none mono"
                            style={{ color: 'var(--iot-accent)' }}
                          >
                            <i className="bi bi-geo-alt-fill me-1" />
                            {s.latitude.toFixed(5)}, {s.longitude.toFixed(5)}
                          </a>
                        )}
                      </td>
                      <td className="small mono text-muted">{s.timeZoneId}</td>
                      <td><span className="badge text-bg-light border">{s.deviceCount ?? 0}</span></td>
                      <td><span className="badge text-bg-light border">{s.brokerCount ?? 0}</span></td>
                      <td className="text-end text-nowrap">
                        {hasPerm('sites.Edit') && (
                          <Link to={`/admin/sites/${s.id}/edit`} className="btn btn-sm btn-outline-primary me-1">
                            <i className="bi bi-pencil me-1" /> Edit
                          </Link>
                        )}
                        {hasPerm('sites.Archive') && (
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Delete site ${s.name}`} onClick={() => deleteSite(s)}>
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

export const SiteFormPage: React.FC = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [form, setForm] = useState({
    code: '',
    name: '',
    location: '',
    latitude: '',
    longitude: '',
    description: '',
    timeZoneId: 'Asia/Kolkata',
    isActive: true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: sites = [], isLoading } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<SiteRow[]>('/api/v1/sites'),
    enabled: isEdit,
  });

  useEffect(() => {
    if (!isEdit || sites.length === 0) return;
    const found = sites.find((s) => s.id === id);
    if (found) {
      setForm({
        code: found.code,
        name: found.name,
        location: found.location ?? '',
        latitude: found.latitude != null ? String(found.latitude) : '',
        longitude: found.longitude != null ? String(found.longitude) : '',
        description: found.description ?? '',
        timeZoneId: found.timeZoneId || 'UTC',
        isActive: found.isActive,
      });
    }
  }, [isEdit, id, sites]);

  const fillGps = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => setForm((f) => ({ ...f, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) })),
      () => setError('Unable to fetch GPS location. Please allow location permission or type coordinates manually.'),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload = {
        code: form.code,
        name: form.name,
        location: form.location || null,
        latitude: form.latitude.trim() !== '' ? Number(form.latitude) : null,
        longitude: form.longitude.trim() !== '' ? Number(form.longitude) : null,
        description: form.description || null,
        timeZoneId: form.timeZoneId || 'UTC',
        isActive: form.isActive,
      };
      if (isEdit) {
        await api.put(`/api/v1/sites/${id}`, payload);
      } else {
        await api.post('/api/v1/sites', payload);
      }
      await qc.invalidateQueries({ queryKey: ['sites'] });
      navigate('/admin/sites');
    } catch (ex) {
      setError((ex as ApiError).detail);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={isEdit ? 'Edit Site' : 'Add New Site'}
        subtitle="Configure site identity, physical location, timezone, and optional GPS coordinates."
        breadcrumbs={[
          { label: 'Dashboard', to: '/' },
          { label: 'Site Master', to: '/admin/sites' },
          { label: isEdit ? 'Edit' : 'New' },
        ]}
        backTo="/admin/sites"
        backLabel="Back to Sites"
      />

      {error && <div className="alert alert-danger small py-2">{error}</div>}

      {isEdit && isLoading ? (
        <SkeletonForm fields={6} />
      ) : (
        <form onSubmit={handleSubmit} className="panel" style={{ maxWidth: 860 }}>
          <div className="panel-header d-flex justify-content-between align-items-center">
            <span className="fw-semibold">Site Details</span>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={fillGps}>
              <i className="bi bi-crosshair me-1" /> Use Current GPS
            </button>
          </div>
          <div className="panel-body">
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Site Code *</label>
                <input className="form-control mono" required disabled={isEdit} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="FARM_A" />
              </div>
              <div className="col-md-8">
                <label className="form-label small fw-semibold">Site Name *</label>
                <input className="form-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="North Borewell Station" />
              </div>
              <div className="col-md-8">
                <label className="form-label small fw-semibold">Location / Address</label>
                <input className="form-control" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Ahmedabad, Gujarat" />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Timezone</label>
                <input className="form-control mono" value={form.timeZoneId} onChange={(e) => setForm({ ...form, timeZoneId: e.target.value })} placeholder="Asia/Kolkata" />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold">Latitude</label>
                <input className="form-control mono" type="number" step="any" min={-90} max={90} value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} placeholder="23.0225" />
              </div>
              <div className="col-md-6">
                <label className="form-label small fw-semibold">Longitude</label>
                <input className="form-control mono" type="number" step="any" min={-180} max={180} value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} placeholder="72.5714" />
              </div>
              <div className="col-12">
                <label className="form-label small fw-semibold">Description</label>
                <textarea rows={3} className="form-control" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4 pt-3 border-top">
              <Link to="/admin/sites" className="btn btn-light">Cancel</Link>
              <button type="submit" className="btn btn-accent" disabled={saving}>
                {saving && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                {isEdit ? 'Save Site Changes' : 'Create Site'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
