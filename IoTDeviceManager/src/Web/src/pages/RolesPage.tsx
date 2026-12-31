import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { PageHeader, Pagination, SkeletonForm, SkeletonTable, useClientPagination } from '../components/UiPrimitives';

interface RoleDto {
  id: string;
  code: string;
  name: string;
  description: string;
  dataScope: 'Own' | 'Assigned' | 'All';
  isSystem: boolean;
  isPrivileged: boolean;
  permissions: string[];
  assignedUserCount: number;
}

interface PermCatalog {
  modules: string[];
  actions: string[];
  permissions: { key: string; module: string; action: string; description: string }[];
}

const scopeBadgeClass = (scope: string) =>
  scope === 'All' ? 'text-bg-primary' : scope === 'Own' ? 'text-bg-warning' : 'text-bg-info';

export const RolesPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const { data: roles = [], isLoading } = useQuery({
    queryKey: ['roles'],
    queryFn: () => api.get<RoleDto[]>('/api/v1/roles'),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter((r) => `${r.code} ${r.name} ${r.description}`.toLowerCase().includes(q));
  }, [roles, search]);

  const pg = useClientPagination(filtered, 10);

  const cloneRole = async (id: string) => {
    setBanner(null);
    try {
      await api.post(`/api/v1/roles/${id}/clone`);
      setBanner({ type: 'success', text: 'Role cloned.' });
      await qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const archiveRole = async (r: RoleDto) => {
    if (!window.confirm(`Archive custom role '${r.name}'?`)) return;
    setBanner(null);
    try {
      await api.del(`/api/v1/roles/${r.id}`);
      setBanner({ type: 'success', text: `Role '${r.name}' archived.` });
      await qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  return (
    <div>
      <PageHeader
        title="Role Master & DataScope"
        subtitle="Deny by default. Action permissions and DataScope (Own / Assigned / All) are evaluated together on every API endpoint and SignalR group."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Role Master' }]}
        actions={
          hasPerm('roles.Create') && (
            <Link to="/admin/roles/new" className="btn btn-sm btn-accent">
              <i className="bi bi-plus-lg me-1" /> New Custom Role
            </Link>
          )
        }
      />

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      <div className="panel mb-3">
        <div className="panel-body py-2">
          <input
            className="form-control form-control-sm"
            style={{ maxWidth: 360 }}
            placeholder="Search role code, name, or description..."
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
                    <th>Role</th>
                    <th>Data Scope</th>
                    <th>Permissions</th>
                    <th>Users</th>
                    <th>Type</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.length === 0 ? (
                    <tr><td colSpan={6} className="text-center py-5 text-muted">No roles found.</td></tr>
                  ) : pg.pageItems.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="fw-semibold">{r.name}</div>
                        <div className="small text-muted mono">{r.code}</div>
                        {r.description && <div className="small text-muted">{r.description}</div>}
                      </td>
                      <td>
                        <span className={`badge ${scopeBadgeClass(r.dataScope || 'Assigned')}`}>
                          Scope: {r.dataScope || 'Assigned'}
                        </span>
                      </td>
                      <td className="mono small">{r.permissions.length}</td>
                      <td><span className="badge text-bg-light border">{r.assignedUserCount}</span></td>
                      <td>
                        {r.isSystem ? <span className="badge text-bg-secondary">System</span> : <span className="badge text-bg-light border">Custom</span>}
                      </td>
                      <td className="text-end text-nowrap">
                        <Link to={`/admin/roles/${r.id}/edit`} className="btn btn-sm btn-outline-primary me-1">
                          <i className="bi bi-grid-3x3-gap me-1" /> {r.code === 'SUPER_ADMIN' ? 'View Matrix' : 'Edit Matrix'}
                        </Link>
                        {hasPerm('roles.Create') && (
                          <button type="button" className="btn btn-sm btn-outline-secondary me-1" onClick={() => cloneRole(r.id)}>Clone</button>
                        )}
                        {!r.isSystem && hasPerm('roles.Archive') && (
                          <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Archive ${r.name}`} onClick={() => archiveRole(r)}>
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

export const RoleFormPage: React.FC = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasPerm } = useAuth();

  const [form, setForm] = useState({
    code: '',
    name: '',
    description: '',
    dataScope: 'Assigned' as 'Own' | 'Assigned' | 'All',
    permissions: [] as string[],
  });
  const [permSearch, setPermSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: roles = [], isLoading: rolesLoading } = useQuery({
    queryKey: ['roles'],
    queryFn: () => api.get<RoleDto[]>('/api/v1/roles'),
    enabled: isEdit,
  });
  const { data: catalog, isLoading: catLoading } = useQuery({
    queryKey: ['permissions'],
    queryFn: () => api.get<PermCatalog>('/api/v1/permissions'),
  });

  const existing = isEdit ? roles.find((r) => r.id === id) : undefined;
  const isSuperRole = existing?.code === 'SUPER_ADMIN';

  useEffect(() => {
    if (!existing) return;
    setForm({
      code: existing.code,
      name: existing.name,
      description: existing.description,
      dataScope: existing.dataScope || 'Assigned',
      permissions: [...existing.permissions],
    });
  }, [existing]);

  const togglePerm = (key: string) => {
    setForm((f) => ({
      ...f,
      permissions: f.permissions.includes(key) ? f.permissions.filter((p) => p !== key) : [...f.permissions, key],
    }));
  };

  const setModuleAll = (mod: string, checked: boolean) => {
    if (!catalog) return;
    const modKeys = catalog.permissions.filter((p) => p.module === mod).map((p) => p.key);
    setForm((f) => {
      const next = new Set(f.permissions);
      modKeys.forEach((k) => (checked ? next.add(k) : next.delete(k)));
      return { ...f, permissions: Array.from(next) };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (isEdit) {
        await api.put(`/api/v1/roles/${id}`, form);
      } else {
        await api.post('/api/v1/roles', form);
      }
      await qc.invalidateQueries({ queryKey: ['roles'] });
      navigate('/admin/roles');
    } catch (ex) {
      setError((ex as ApiError).detail);
    } finally {
      setSaving(false);
    }
  };

  const modules = (catalog?.modules ?? []).filter((m) => !permSearch || m.toLowerCase().includes(permSearch.toLowerCase()));

  return (
    <div>
      <PageHeader
        title={isEdit ? `Role Matrix — ${existing?.name ?? ''}` : 'Create Custom Role'}
        subtitle="Configure default DataScope and granular module × action permissions."
        breadcrumbs={[
          { label: 'Dashboard', to: '/' },
          { label: 'Role Master', to: '/admin/roles' },
          { label: isEdit ? 'Edit Matrix' : 'New Role' },
        ]}
        backTo="/admin/roles"
        backLabel="Back to Roles"
      />

      {error && <div className="alert alert-danger small py-2">{error}</div>}

      {(isEdit && rolesLoading) || catLoading || !catalog ? (
        <SkeletonForm fields={8} />
      ) : (
        <form onSubmit={handleSubmit} className="panel">
          <div className="panel-header">
            <span className="fw-semibold">{isSuperRole ? 'Super Admin (Protected Built-In)' : 'Role Configuration & Permission Matrix'}</span>
            <input className="form-control form-control-sm" style={{ maxWidth: 200 }} placeholder="Filter module..." value={permSearch} onChange={(e) => setPermSearch(e.target.value)} />
          </div>
          <div className="panel-body">
            <div className="row g-3 mb-3">
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Code *</label>
                <input className="form-control mono" required disabled={isEdit} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="FIELD_SUPERVISOR" />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Display Name *</label>
                <input className="form-control" required disabled={isSuperRole} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Default Data Scope</label>
                <select
                  className="form-select"
                  disabled={isSuperRole}
                  value={isSuperRole ? 'All' : form.dataScope}
                  onChange={(e) => setForm({ ...form, dataScope: e.target.value as 'Own' | 'Assigned' | 'All' })}
                >
                  <option value="Own">Own (created by user)</option>
                  <option value="Assigned">Assigned (assigned sites/devices)</option>
                  <option value="All">All (see all records)</option>
                </select>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Description</label>
                <input className="form-control" disabled={isSuperRole} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
            </div>

            <div className="table-responsive">
              <table className="table table-bordered table-sm small mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Module</th>
                    <th className="text-center">All</th>
                    {catalog.actions.map((a) => <th key={a} className="text-center" style={{ fontSize: '0.68rem' }}>{a}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {modules.map((mod) => {
                    const modPerms = catalog.permissions.filter((p) => p.module === mod);
                    const allChecked = modPerms.every((p) => form.permissions.includes(p.key));
                    return (
                      <tr key={mod}>
                        <td className="fw-semibold mono">{mod}</td>
                        <td className="matrix-cell">
                          <input type="checkbox" className="form-check-input" checked={allChecked} disabled={isSuperRole} onChange={(e) => setModuleAll(mod, e.target.checked)} />
                        </td>
                        {catalog.actions.map((act) => {
                          const def = modPerms.find((p) => p.action === act);
                          if (!def) return <td key={act} className="matrix-cell text-muted">·</td>;
                          return (
                            <td key={act} className="matrix-cell" title={def.description}>
                              <input
                                type="checkbox"
                                className="form-check-input"
                                checked={form.permissions.includes(def.key)}
                                disabled={isSuperRole}
                                onChange={() => togglePerm(def.key)}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="d-flex justify-content-between align-items-center mt-4 pt-3 border-top">
              <span className="small text-muted">{form.permissions.length} permission(s) selected</span>
              <div className="d-flex gap-2">
                <Link to="/admin/roles" className="btn btn-light">Back</Link>
                {!isSuperRole && (hasPerm('roles.Edit') || hasPerm('roles.Create')) && (
                  <button type="submit" className="btn btn-accent" disabled={saving}>
                    {saving && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                    {isEdit ? 'Save Role Matrix' : 'Create Role'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
