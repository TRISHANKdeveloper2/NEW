import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatRelative } from '../api';
import { useAuth } from '../auth';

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
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [resetLinkModal, setResetLinkModal] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [assignTarget, setAssignTarget] = useState<UserRow | null>(null);
  const [devSearch, setDevSearch] = useState('');

  const [newUser, setNewUser] = useState({
    username: '', email: '', displayName: '', phone: '', password: '',
    dataScope: '',
    roleIds: [] as string[], siteIds: [] as string[], brokerIds: [] as number[], deviceIds: [] as number[],
  });

  const [editAssign, setEditAssign] = useState({
    dataScope: '',
    roleIds: [] as string[], siteIds: [] as string[], brokerIds: [] as number[], deviceIds: [] as number[],
  });

  const { data: usersResp, isLoading } = useQuery({
    queryKey: ['users', search, roleFilter, siteFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (roleFilter) qs.set('roleId', roleFilter);
      if (siteFilter) qs.set('siteId', siteFilter);
      return api.get<{ items: UserRow[]; total: number }>(`/api/v1/users?${qs.toString()}`);
    },
  });

  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<RoleOpt[]>('/api/v1/roles') });
  const { data: sites = [] } = useQuery({ queryKey: ['sites'], queryFn: () => api.get<SiteOpt[]>('/api/v1/sites'), enabled: hasPerm('sites.View') });
  const { data: brokers = [] } = useQuery({ queryKey: ['brokers'], queryFn: () => api.get<BrokerOpt[]>('/api/v1/brokers'), enabled: hasPerm('brokers.View') });
  const { data: devices = [] } = useQuery({ queryKey: ['devices-all'], queryFn: () => api.get<DeviceOpt[]>('/api/v1/devices'), enabled: hasPerm('devices.View') });

  const toggleArr = <T,>(arr: T[], item: T) => (arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      await api.post('/api/v1/users', {
        ...newUser,
        dataScope: newUser.dataScope || null,
        mustChangePassword: true,
        password: newUser.password || null,
      });
      setShowCreate(false);
      setNewUser({ username: '', email: '', displayName: '', phone: '', password: '', dataScope: '', roleIds: [], siteIds: [], brokerIds: [], deviceIds: [] });
      setBanner({ type: 'success', text: 'User created. Issue a one-time reset link if no initial password was supplied.' });
      await qc.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const openAssign = async (u: UserRow) => {
    setBanner(null);
    const detail = await api.get<{ assignment: { roleIds: string[]; siteIds: string[]; brokerIds: number[]; deviceIds: number[]; dataScope?: string | null } }>(`/api/v1/users/${u.id}`);
    setEditAssign({
      roleIds: detail.assignment.roleIds,
      siteIds: detail.assignment.siteIds,
      brokerIds: detail.assignment.brokerIds,
      deviceIds: detail.assignment.deviceIds,
      dataScope: detail.assignment.dataScope || '',
    });
    setAssignTarget(u);
  };

  const saveAssign = async () => {
    if (!assignTarget) return;
    try {
      await api.put(`/api/v1/users/${assignTarget.id}/assignments`, {
        ...editAssign,
        dataScope: editAssign.dataScope || null,
      });
      setAssignTarget(null);
      setBanner({ type: 'success', text: 'Assignments & DataScope updated. Active live connections were refreshed immediately.' });
      await qc.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const userAction = async (u: UserRow, action: 'activate' | 'deactivate' | 'unlock' | 'revoke' | 'reset-link' | 'archive') => {
    setBanner(null);
    try {
      if (action === 'activate' || action === 'deactivate') {
        await api.post(`/api/v1/users/${u.id}/status`, { isActive: action === 'activate' });
      } else if (action === 'unlock') {
        await api.post(`/api/v1/users/${u.id}/unlock`);
      } else if (action === 'revoke') {
        await api.post(`/api/v1/users/${u.id}/revoke-sessions`);
      } else if (action === 'reset-link') {
        const res = await api.post<{ resetUrl: string; expiresAtUtc: string }>(`/api/v1/users/${u.id}/reset-link`);
        setResetLinkModal(res.resetUrl);
      } else if (action === 'archive') {
        if (!window.confirm(`Archive user '${u.username}'?`)) return;
        await api.del(`/api/v1/users/${u.id}`);
      }
      await qc.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const effectivePerms = Array.from(
    new Set(roles.filter((r) => editAssign.roleIds.includes(r.id)).flatMap((r) => r.permissions)),
  ).sort();

  const filteredDevices = devices.filter(
    (d) => !devSearch || d.deviceCode.toLowerCase().includes(devSearch.toLowerCase()) || d.name.toLowerCase().includes(devSearch.toLowerCase()),
  );

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0">User Master</h1>
          <small className="text-muted">Manage accounts, roles, site/broker/device scope assignments, lockouts, and one-time reset links.</small>
        </div>
        {hasPerm('users.Create') && (
          <button type="button" className="btn btn-accent" onClick={() => setShowCreate(true)}>
            <i className="bi bi-person-plus me-1" /> Add User
          </button>
        )}
      </div>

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

      {showCreate && (
        <div className="panel mb-3">
          <div className="panel-header">
            <span className="fw-semibold">Create User</span>
            <button type="button" className="btn-close" onClick={() => setShowCreate(false)} aria-label="Close" />
          </div>
          <form onSubmit={handleCreate} className="panel-body">
            <div className="row g-3">
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Username *</label>
                <input className="form-control" required value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Email *</label>
                <input type="email" className="form-control" required value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Display Name *</label>
                <input className="form-control" required value={newUser.displayName} onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small">Initial Password (optional)</label>
                <input type="password" className="form-control" autoComplete="new-password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} placeholder="Blank = reset link required" />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Data Scope Override</label>
                <select className="form-select form-select-sm" value={newUser.dataScope} onChange={(e) => setNewUser({ ...newUser, dataScope: e.target.value })}>
                  <option value="">Inherit from assigned role(s)</option>
                  <option value="Own">Own (only items created by user)</option>
                  <option value="Assigned">Assigned (assigned sites/devices)</option>
                  <option value="All">All (see all records, incl. Super Admin&apos;s)</option>
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Assign Roles</label>
                <div className="d-flex flex-wrap gap-2">
                  {roles.map((r) => (
                    <label key={r.id} className="btn btn-sm btn-outline-secondary">
                      <input type="checkbox" className="form-check-input me-1" checked={newUser.roleIds.includes(r.id)} onChange={() => setNewUser({ ...newUser, roleIds: toggleArr(newUser.roleIds, r.id) })} />
                      {r.name}
                    </label>
                  ))}
                </div>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Assign Sites</label>
                <div className="d-flex flex-wrap gap-2">
                  {sites.map((s) => (
                    <label key={s.id} className="btn btn-sm btn-outline-secondary">
                      <input type="checkbox" className="form-check-input me-1" checked={newUser.siteIds.includes(s.id)} onChange={() => setNewUser({ ...newUser, siteIds: toggleArr(newUser.siteIds, s.id) })} />
                      {s.name}
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-3">
              <button type="button" className="btn btn-light" onClick={() => setShowCreate(false)}>Cancel</button>
              <button type="submit" className="btn btn-accent">Create User</button>
            </div>
          </form>
        </div>
      )}

      {assignTarget && (
        <div className="panel mb-3">
          <div className="panel-header">
            <span className="fw-semibold">Manage Scope &amp; Roles — {assignTarget.displayName} ({assignTarget.username})</span>
            <button type="button" className="btn-close" onClick={() => setAssignTarget(null)} aria-label="Close" />
          </div>
          <div className="panel-body">
            <div className="row g-3">
              <div className="col-md-6">
                <div className="mb-3">
                  <label className="form-label small fw-semibold mb-1">Data Scope Override</label>
                  <select className="form-select form-select-sm" value={editAssign.dataScope} onChange={(e) => setEditAssign({ ...editAssign, dataScope: e.target.value })}>
                    <option value="">Inherit from assigned role(s)</option>
                    <option value="Own">Own (only created/assigned items)</option>
                    <option value="Assigned">Assigned (assigned sites/brokers/devices)</option>
                    <option value="All">All (see all records, incl. Super Admin&apos;s)</option>
                  </select>
                  <div className="form-text small">
                    Giving an Admin <code>All</code> lets them view and manage records created by Super Admin within their role permissions.
                  </div>
                </div>
                <div className="small fw-semibold mb-1">Roles</div>
                <div className="d-flex flex-wrap gap-2 mb-3">
                  {roles.map((r) => (
                    <label key={r.id} className="btn btn-sm btn-outline-secondary">
                      <input type="checkbox" className="form-check-input me-1" checked={editAssign.roleIds.includes(r.id)} onChange={() => setEditAssign({ ...editAssign, roleIds: toggleArr(editAssign.roleIds, r.id) })} />
                      {r.name}
                    </label>
                  ))}
                </div>
                <div className="small fw-semibold mb-1">Sites</div>
                <div className="d-flex flex-wrap gap-2 mb-3">
                  {sites.map((s) => (
                    <label key={s.id} className="btn btn-sm btn-outline-secondary">
                      <input type="checkbox" className="form-check-input me-1" checked={editAssign.siteIds.includes(s.id)} onChange={() => setEditAssign({ ...editAssign, siteIds: toggleArr(editAssign.siteIds, s.id) })} />
                      {s.name}
                    </label>
                  ))}
                </div>
                <div className="small fw-semibold mb-1">Direct Brokers</div>
                <div className="d-flex flex-wrap gap-2">
                  {brokers.map((b) => (
                    <label key={b.id} className="btn btn-sm btn-outline-secondary">
                      <input type="checkbox" className="form-check-input me-1" checked={editAssign.brokerIds.includes(b.id)} onChange={() => setEditAssign({ ...editAssign, brokerIds: toggleArr(editAssign.brokerIds, b.id) })} />
                      {b.name}
                    </label>
                  ))}
                </div>
              </div>
              <div className="col-md-6">
                <div className="d-flex justify-content-between align-items-center mb-1">
                  <span className="small fw-semibold">Direct Device Grants ({editAssign.deviceIds.length})</span>
                  <input className="form-control form-control-sm" style={{ maxWidth: 180 }} placeholder="Search device ID..." value={devSearch} onChange={(e) => setDevSearch(e.target.value)} />
                </div>
                <div className="border rounded p-2" style={{ maxHeight: 160, overflowY: 'auto' }}>
                  {filteredDevices.map((d) => (
                    <div key={d.id} className="form-check">
                      <input id={`dev-chk-${d.id}`} type="checkbox" className="form-check-input" checked={editAssign.deviceIds.includes(d.id)} onChange={() => setEditAssign({ ...editAssign, deviceIds: toggleArr(editAssign.deviceIds, d.id) })} />
                      <label htmlFor={`dev-chk-${d.id}`} className="form-check-label small">
                        <span className="mono fw-semibold">{d.deviceCode}</span> — {d.name}
                      </label>
                    </div>
                  ))}
                </div>
                <div className="small fw-semibold mt-3 mb-1">Effective Permissions Preview ({effectivePerms.length})</div>
                <div className="d-flex flex-wrap gap-1" style={{ maxHeight: 80, overflowY: 'auto' }}>
                  {effectivePerms.map((p) => <span key={p} className="badge text-bg-light border mono" style={{ fontSize: '0.68rem' }}>{p}</span>)}
                </div>
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-3">
              <button type="button" className="btn btn-light" onClick={() => setAssignTarget(null)}>Cancel</button>
              <button type="button" className="btn btn-accent" onClick={saveAssign}>Save Assignments</button>
            </div>
          </div>
        </div>
      )}

      <div className="panel mb-3">
        <div className="panel-body py-2">
          <div className="row g-2">
            <div className="col-md-5"><input className="form-control form-control-sm" placeholder="Search name, username, email..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <div className="col-md-3">
              <select className="form-select form-select-sm" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                <option value="">All Roles</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="col-md-3">
              <select className="form-select form-select-sm" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
                <option value="">All Sites</option>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="table-responsive">
          <table className="table table-iot table-hover">
            <thead>
              <tr><th>User</th><th>Roles</th><th>Scope</th><th>Status</th><th>Last Login</th><th className="text-end">Actions</th></tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="text-center py-4 text-muted">Loading users...</td></tr>
              ) : (usersResp?.items ?? []).map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="fw-semibold">{u.displayName}</div>
                    <div className="small text-muted"><span className="mono">{u.username}</span> · {u.email}</div>
                  </td>
                  <td>{u.roles.map((r) => <span key={r.id} className="badge text-bg-light border me-1">{r.name}</span>)}</td>
                  <td className="small">
                    <span className={`badge ${scopeBadgeClass(u.dataScope || (u.allResourcesScope ? 'All' : 'Assigned'))} me-1`}>
                      Scope: {u.dataScope || (u.allResourcesScope ? 'All' : 'Assigned')}
                    </span>
                    {!u.allResourcesScope && u.dataScope !== 'All' && (
                      <div className="text-muted mt-1" style={{ fontSize: '0.75rem' }}>
                        {u.sites.length} site(s), {u.deviceCount} device(s)
                      </div>
                    )}
                    {u.dataScopeOverride && (
                      <div className="text-muted" style={{ fontSize: '0.7rem' }}>Override</div>
                    )}
                  </td>
                  <td>
                    {u.isLocked ? <span className="status-badge status-failed">Locked</span>
                      : u.isActive ? <span className="status-badge status-online">Active</span>
                      : <span className="status-badge status-unknown">Disabled</span>}
                    {u.mfaEnabled && <span className="badge text-bg-success-subtle text-success border ms-1">MFA</span>}
                  </td>
                  <td className="small text-muted">{formatRelative(u.lastLoginAtUtc)}</td>
                  <td className="text-end text-nowrap">
                    {hasPerm('users.Assign') && <button type="button" className="btn btn-sm btn-outline-primary me-1" onClick={() => openAssign(u)}>Scope</button>}
                    {hasPerm('users.Edit') && (
                      <>
                        <button type="button" className="btn btn-sm btn-outline-secondary me-1" onClick={() => userAction(u, 'reset-link')}>Reset Link</button>
                        <button type="button" className="btn btn-sm btn-outline-secondary me-1" onClick={() => userAction(u, 'revoke')}>Revoke</button>
                        {u.isLocked && <button type="button" className="btn btn-sm btn-outline-warning me-1" onClick={() => userAction(u, 'unlock')}>Unlock</button>}
                        <button type="button" className="btn btn-sm btn-outline-warning me-1" onClick={() => userAction(u, u.isActive ? 'deactivate' : 'activate')}>
                          {u.isActive ? 'Disable' : 'Enable'}
                        </button>
                      </>
                    )}
                    {hasPerm('users.Archive') && (
                      <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Archive user ${u.username}`} title={`Archive ${u.username}`} onClick={() => userAction(u, 'archive')}>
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
  );
};
