import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatRelative } from '../api';
import { useAuth } from '../auth';
import { PageHeader, Pagination, SkeletonForm, SkeletonTable } from '../components/UiPrimitives';

interface UserRow {
  id: string;
  username: string;
  email: string;
  displayName: string;
  phone?: string | null;
  isActive: boolean;
  isLocked: boolean;
  mfaEnabled: boolean;
  lastLoginAtUtc?: string | null;
  createdAtUtc: string;
  version: number;
  roles: { id: string; code: string; name: string }[];
  sites: { id: string; name: string }[];
  brokerCount: number;
  deviceCount: number;
  dataScope?: string;
  dataScopeOverride?: string | null;
  allResourcesScope: boolean;
}

interface UserDetail extends UserRow {
  assignment: {
    roleIds: string[];
    siteIds: string[];
    brokerIds: number[];
    deviceIds: number[];
    dataScope?: string | null;
  };
  effectivePermissions: string[];
  auditHistory: { id: string; action: string; result: string; summary?: string; timestampUtc: string }[];
}

interface RoleOpt { id: string; code: string; name: string; dataScope?: string; permissions: string[]; }
interface SiteOpt { id: string; name: string; code: string; }
interface BrokerOpt { id: number; name: string; }
interface DeviceOpt { id: number; deviceCode: string; name: string; siteId?: string | null; }

const scopeBadgeClass = (scope?: string) =>
  scope === 'All' ? 'text-bg-primary' : scope === 'Own' ? 'text-bg-warning' : 'text-bg-info';

export const UsersPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [siteFilter, setSiteFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [resetLinkModal, setResetLinkModal] = useState<string | null>(null);

  const { data: usersResp, isLoading } = useQuery({
    queryKey: ['users', search, roleFilter, siteFilter, page, pageSize],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (roleFilter) qs.set('roleId', roleFilter);
      if (siteFilter) qs.set('siteId', siteFilter);
      qs.set('page', String(page));
      qs.set('pageSize', String(pageSize));
      return api.get<{ items: UserRow[]; total: number; page: number; pageSize: number }>(`/api/v1/users?${qs.toString()}`);
    },
  });

  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<RoleOpt[]>('/api/v1/roles') });
  const { data: sites = [] } = useQuery({ queryKey: ['sites'], queryFn: () => api.get<SiteOpt[]>('/api/v1/sites'), enabled: hasPerm('sites.View') });

  const userAction = async (u: UserRow, action: 'activate' | 'deactivate' | 'unlock' | 'revoke' | 'reset-link' | 'archive') => {
    setBanner(null);
    try {
      if (action === 'activate' || action === 'deactivate') {
        await api.post(`/api/v1/users/${u.id}/status`, { isActive: action === 'activate' });
        setBanner({ type: 'success', text: action === 'activate' ? 'User activated.' : 'User deactivated and sessions revoked.' });
      } else if (action === 'unlock') {
        await api.post(`/api/v1/users/${u.id}/unlock`);
        setBanner({ type: 'success', text: 'User unlocked.' });
      } else if (action === 'revoke') {
        await api.post(`/api/v1/users/${u.id}/revoke-sessions`);
        setBanner({ type: 'info', text: 'All active sessions revoked.' });
      } else if (action === 'reset-link') {
        const res = await api.post<{ resetUrl: string; expiresAtUtc: string }>(`/api/v1/users/${u.id}/reset-link`);
        setResetLinkModal(res.resetUrl);
      } else if (action === 'archive') {
        if (!window.confirm(`Archive user '${u.username}'?`)) return;
        await api.del(`/api/v1/users/${u.id}`);
        setBanner({ type: 'success', text: `User '${u.username}' archived.` });
      }
      await qc.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  return (
    <div>
      <PageHeader
        title="User Master"
        subtitle="Manage accounts, roles, site/broker/device scopes, DataScope overrides, lockouts, and one-time reset links."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'User Master' }]}
        actions={
          hasPerm('users.Create') && (
            <Link to="/admin/users/new" className="btn btn-sm btn-accent">
              <i className="bi bi-person-plus me-1" /> Add User
            </Link>
          )
        }
      />

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      {resetLinkModal && (
        <div className="alert alert-warning">
          <div className="d-flex justify-content-between align-items-center">
            <strong>One-Time Password Reset Link (24h expiry, shown once):</strong>
            <button type="button" className="btn-close" onClick={() => setResetLinkModal(null)} aria-label="Close" />
          </div>
          <div className="input-group input-group-sm mt-2">
            <input className="form-control mono" readOnly value={resetLinkModal} />
            <button type="button" className="btn btn-outline-dark" onClick={() => void navigator.clipboard.writeText(resetLinkModal)}>Copy</button>
          </div>
        </div>
      )}

      <div className="panel mb-3">
        <div className="panel-body py-2">
          <div className="row g-2">
            <div className="col-md-5">
              <input
                className="form-control form-control-sm"
                placeholder="Search name, username, email..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              />
            </div>
            <div className="col-md-3">
              <select className="form-select form-select-sm" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}>
                <option value="">All Roles</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="col-md-3">
              <select className="form-select form-select-sm" value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); setPage(1); }}>
                <option value="">All Sites</option>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="panel">
        {isLoading ? (
          <SkeletonTable rows={6} cols={6} />
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead>
                  <tr><th>User</th><th>Roles</th><th>Data Scope</th><th>Status</th><th>Last Login</th><th className="text-end">Actions</th></tr>
                </thead>
                <tbody>
                  {(usersResp?.items ?? []).length === 0 ? (
                    <tr><td colSpan={6} className="text-center py-5 text-muted">No users matched your filters.</td></tr>
                  ) : (usersResp?.items ?? []).map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="fw-semibold">{u.displayName}</div>
                        <div className="small text-muted"><span className="mono">{u.username}</span> · {u.email}</div>
                      </td>
                      <td>{u.roles.map((r) => <span key={r.id} className="badge text-bg-light border me-1">{r.name}</span>)}</td>
                      <td className="small">
                        <span className={`badge ${scopeBadgeClass(u.dataScope || (u.allResourcesScope ? 'All' : 'Assigned'))}`}>
                          Scope: {u.dataScope || (u.allResourcesScope ? 'All' : 'Assigned')}
                        </span>
                        {!u.allResourcesScope && u.dataScope !== 'All' && (
                          <div className="text-muted mt-1" style={{ fontSize: '0.73rem' }}>
                            {u.sites.length} site(s), {u.deviceCount} device(s)
                          </div>
                        )}
                        {u.dataScopeOverride && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Override</div>}
                      </td>
                      <td>
                        {u.isLocked ? <span className="status-badge status-failed">Locked</span>
                          : u.isActive ? <span className="status-badge status-online">Active</span>
                          : <span className="status-badge status-unknown">Disabled</span>}
                        {u.mfaEnabled && <span className="badge text-bg-success-subtle text-success border ms-1">MFA</span>}
                      </td>
                      <td className="small text-muted">{formatRelative(u.lastLoginAtUtc)}</td>
                      <td className="text-end text-nowrap">
                        {(hasPerm('users.Edit') || hasPerm('users.Assign')) && (
                          <Link to={`/admin/users/${u.id}/edit`} className="btn btn-sm btn-outline-primary me-1">
                            <i className="bi bi-pencil me-1" /> Edit / Scope
                          </Link>
                        )}
                        {hasPerm('users.Edit') && (
                          <>
                            <button type="button" className="btn btn-sm btn-outline-secondary me-1" onClick={() => userAction(u, 'reset-link')}>Reset</button>
                            <button type="button" className="btn btn-sm btn-outline-secondary me-1" onClick={() => userAction(u, 'revoke')}>Revoke</button>
                            {u.isLocked && <button type="button" className="btn btn-sm btn-outline-warning me-1" onClick={() => userAction(u, 'unlock')}>Unlock</button>}
                            <button type="button" className="btn btn-sm btn-outline-warning me-1" onClick={() => userAction(u, u.isActive ? 'deactivate' : 'activate')}>
                              {u.isActive ? 'Disable' : 'Enable'}
                            </button>
                          </>
                        )}
                        {hasPerm('users.Archive') && (
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Archive user ${u.username}`} onClick={() => userAction(u, 'archive')}>
                            <i className="bi bi-archive" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={usersResp?.total ?? 0}
              onPageChange={setPage}
              onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            />
          </>
        )}
      </div>
    </div>
  );
};

export const UserFormPage: React.FC = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasPerm } = useAuth();

  const [devSearch, setDevSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(1);

  const [form, setForm] = useState({
    username: '',
    email: '',
    displayName: '',
    phone: '',
    password: '',
    dataScope: '',
    roleIds: [] as string[],
    siteIds: [] as string[],
    brokerIds: [] as number[],
    deviceIds: [] as number[],
  });

  const { data: detail, isLoading } = useQuery({
    queryKey: ['user-detail', id],
    queryFn: () => api.get<UserDetail>(`/api/v1/users/${id}`),
    enabled: isEdit,
  });

  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<RoleOpt[]>('/api/v1/roles') });
  const { data: sites = [] } = useQuery({ queryKey: ['sites'], queryFn: () => api.get<SiteOpt[]>('/api/v1/sites'), enabled: hasPerm('sites.View') });
  const { data: brokers = [] } = useQuery({ queryKey: ['brokers'], queryFn: () => api.get<BrokerOpt[]>('/api/v1/brokers'), enabled: hasPerm('brokers.View') });
  const { data: devices = [] } = useQuery({ queryKey: ['devices-all'], queryFn: () => api.get<DeviceOpt[]>('/api/v1/devices'), enabled: hasPerm('devices.View') });

  useEffect(() => {
    if (!detail) return;
    setVersion(detail.version);
    setForm({
      username: detail.username,
      email: detail.email,
      displayName: detail.displayName,
      phone: detail.phone ?? '',
      password: '',
      dataScope: detail.assignment.dataScope || '',
      roleIds: detail.assignment.roleIds,
      siteIds: detail.assignment.siteIds,
      brokerIds: detail.assignment.brokerIds,
      deviceIds: detail.assignment.deviceIds,
    });
  }, [detail]);

  const toggleArr = <T,>(arr: T[], item: T) => (arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item]);

  const effectivePerms = Array.from(
    new Set(roles.filter((r) => form.roleIds.includes(r.id)).flatMap((r) => r.permissions)),
  ).sort();

  const filteredDevices = devices.filter(
    (d) => !devSearch || d.deviceCode.toLowerCase().includes(devSearch.toLowerCase()) || d.name.toLowerCase().includes(devSearch.toLowerCase()),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (isEdit) {
        await api.put(`/api/v1/users/${id}`, {
          displayName: form.displayName,
          email: form.email,
          phone: form.phone || null,
          version,
          roleIds: form.roleIds,
          siteIds: form.siteIds,
          brokerIds: form.brokerIds,
          deviceIds: form.deviceIds,
          dataScope: form.dataScope || '',
        });
      } else {
        await api.post('/api/v1/users', {
          username: form.username,
          email: form.email,
          displayName: form.displayName,
          phone: form.phone || null,
          password: form.password || null,
          mustChangePassword: true,
          roleIds: form.roleIds,
          siteIds: form.siteIds,
          brokerIds: form.brokerIds,
          deviceIds: form.deviceIds,
          dataScope: form.dataScope || null,
        });
      }
      await qc.invalidateQueries({ queryKey: ['users'] });
      navigate('/admin/users');
    } catch (ex) {
      setError((ex as ApiError).detail);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={isEdit ? `Edit User — ${detail?.displayName ?? ''}` : 'Create New User'}
        subtitle="Configure account details, roles, DataScope override (Own / Assigned / All), and resource grants."
        breadcrumbs={[
          { label: 'Dashboard', to: '/' },
          { label: 'User Master', to: '/admin/users' },
          { label: isEdit ? 'Edit & Scope' : 'New User' },
        ]}
        backTo="/admin/users"
        backLabel="Back to Users"
      />

      {error && <div className="alert alert-danger small py-2">{error}</div>}

      {isEdit && isLoading ? (
        <SkeletonForm fields={8} />
      ) : (
        <form onSubmit={handleSubmit}>
          <div className="panel mb-3">
            <div className="panel-header"><span className="fw-semibold">Account Details</span></div>
            <div className="panel-body">
              <div className="row g-3">
                <div className="col-md-3">
                  <label className="form-label small fw-semibold">Username *</label>
                  <input className="form-control mono" required disabled={isEdit} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="john.ops" />
                  {isEdit && <div className="form-text small">Username cannot be changed.</div>}
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-semibold">Display Name *</label>
                  <input className="form-control" required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder="John Doe" />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-semibold">Email Address *</label>
                  <input type="email" className="form-control" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="john@company.com" />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-semibold">Phone (optional)</label>
                  <input className="form-control" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 ..." />
                </div>
                {!isEdit && (
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Initial Password (optional)</label>
                    <input type="password" className="form-control" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Leave blank to issue a one-time reset link" />
                  </div>
                )}
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Data Scope Override</label>
                  <select className="form-select" value={form.dataScope} onChange={(e) => setForm({ ...form, dataScope: e.target.value })}>
                    <option value="">Inherit from assigned role(s)</option>
                    <option value="Own">Own (only items created by user)</option>
                    <option value="Assigned">Assigned (assigned sites/brokers/devices)</option>
                    <option value="All">All (see all records, incl. Super Admin&apos;s)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="panel mb-3">
            <div className="panel-header"><span className="fw-semibold">Roles &amp; Resource Scope</span></div>
            <div className="panel-body">
              <div className="row g-4">
                <div className="col-lg-6">
                  <div className="small fw-semibold mb-2">Assigned Roles</div>
                  <div className="d-flex flex-wrap gap-2 mb-3">
                    {roles.map((r) => (
                      <label key={r.id} className="btn btn-sm btn-outline-secondary">
                        <input type="checkbox" className="form-check-input me-1" checked={form.roleIds.includes(r.id)} onChange={() => setForm({ ...form, roleIds: toggleArr(form.roleIds, r.id) })} />
                        {r.name}
                      </label>
                    ))}
                  </div>
                  <div className="small fw-semibold mb-2">Assigned Sites</div>
                  <div className="d-flex flex-wrap gap-2 mb-3">
                    {sites.length === 0 ? <span className="small text-muted">No sites created yet.</span> : sites.map((s) => (
                      <label key={s.id} className="btn btn-sm btn-outline-secondary">
                        <input type="checkbox" className="form-check-input me-1" checked={form.siteIds.includes(s.id)} onChange={() => setForm({ ...form, siteIds: toggleArr(form.siteIds, s.id) })} />
                        {s.name}
                      </label>
                    ))}
                  </div>
                  <div className="small fw-semibold mb-2">Direct Brokers</div>
                  <div className="d-flex flex-wrap gap-2">
                    {brokers.length === 0 ? <span className="small text-muted">No brokers created yet.</span> : brokers.map((b) => (
                      <label key={b.id} className="btn btn-sm btn-outline-secondary">
                        <input type="checkbox" className="form-check-input me-1" checked={form.brokerIds.includes(b.id)} onChange={() => setForm({ ...form, brokerIds: toggleArr(form.brokerIds, b.id) })} />
                        {b.name}
                      </label>
                    ))}
                  </div>
                </div>

                <div className="col-lg-6">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <span className="small fw-semibold">Direct Device Grants ({form.deviceIds.length})</span>
                    <input className="form-control form-control-sm" style={{ maxWidth: 200 }} placeholder="Search device ID..." value={devSearch} onChange={(e) => setDevSearch(e.target.value)} />
                  </div>
                  <div className="border rounded p-2 mb-3" style={{ maxHeight: 190, overflowY: 'auto' }}>
                    {filteredDevices.length === 0 ? (
                      <div className="small text-muted p-2">No devices found.</div>
                    ) : filteredDevices.map((d) => (
                      <div key={d.id} className="form-check">
                        <input id={`dev-chk-${d.id}`} type="checkbox" className="form-check-input" checked={form.deviceIds.includes(d.id)} onChange={() => setForm({ ...form, deviceIds: toggleArr(form.deviceIds, d.id) })} />
                        <label htmlFor={`dev-chk-${d.id}`} className="form-check-label small">
                          <span className="mono fw-semibold">{d.deviceCode}</span> — {d.name}
                        </label>
                      </div>
                    ))}
                  </div>
                  <div className="small fw-semibold mb-1">Effective Permissions Preview ({effectivePerms.length})</div>
                  <div className="d-flex flex-wrap gap-1" style={{ maxHeight: 110, overflowY: 'auto' }}>
                    {effectivePerms.map((p) => <span key={p} className="badge text-bg-light border mono" style={{ fontSize: '0.67rem' }}>{p}</span>)}
                  </div>
                </div>
              </div>
              <div className="d-flex justify-content-end gap-2 mt-4 pt-3 border-top">
                <Link to="/admin/users" className="btn btn-light">Cancel</Link>
                <button type="submit" className="btn btn-accent" disabled={saving}>
                  {saving && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                  {isEdit ? 'Save User & Refresh Scope' : 'Create User'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {isEdit && detail && (detail.auditHistory ?? []).length > 0 && (
        <div className="panel">
          <div className="panel-header"><span className="fw-semibold">Recent Audit Activity</span></div>
          <div className="table-responsive">
            <table className="table table-iot small">
              <thead><tr><th>Time</th><th>Action</th><th>Result</th><th>Summary</th></tr></thead>
              <tbody>
                {(detail.auditHistory ?? []).slice(0, 10).map((a) => (
                  <tr key={a.id}>
                    <td className="mono text-muted">{new Date(a.timestampUtc).toLocaleString()}</td>
                    <td className="fw-semibold">{a.action}</td>
                    <td><span className={`badge ${a.result === 'Success' ? 'text-bg-success-subtle text-success' : 'text-bg-danger-subtle text-danger'}`}>{a.result}</span></td>
                    <td className="text-muted">{a.summary || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
