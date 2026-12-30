import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';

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
  const [selected, setSelected] = useState<RoleDto | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', description: '', dataScope: 'Assigned' as 'Own' | 'Assigned' | 'All', permissions: [] as string[] });
  const [permSearch, setPermSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<RoleDto[]>('/api/v1/roles') });
  const { data: catalog } = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<PermCatalog>('/api/v1/permissions') });

  const startCreate = () => {
    setIsNew(true);
    setSelected(null);
    setForm({ code: '', name: '', description: '', dataScope: 'Assigned', permissions: [] });
  };

  const openRole = (r: RoleDto) => {
    setIsNew(false);
    setSelected(r);
    setForm({ code: r.code, name: r.name, description: r.description, dataScope: r.dataScope || 'Assigned', permissions: [...r.permissions] });
  };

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

  const save = async () => {
    setBanner(null);
    try {
      if (isNew) {
        await api.post('/api/v1/roles', form);
        setBanner({ type: 'success', text: 'Custom role created.' });
      } else if (selected) {
        await api.put(`/api/v1/roles/${selected.id}`, form);
        setBanner({ type: 'success', text: 'Role updated and live sessions refreshed.' });
      }
      setIsNew(false);
      setSelected(null);
      await qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const cloneRole = async (id: string) => {
    try {
      await api.post(`/api/v1/roles/${id}/clone`);
      setBanner({ type: 'success', text: 'Role cloned.' });
      await qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const archiveRole = async (id: string) => {
    if (!window.confirm('Archive this custom role?')) return;
    try {
      await api.del(`/api/v1/roles/${id}`);
      await qc.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const modules = (catalog?.modules ?? []).filter((m) => !permSearch || m.toLowerCase().includes(permSearch.toLowerCase()));

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0">Role Master &amp; Permission Matrix</h1>
          <small className="text-muted">Deny by default. Action permissions and DataScope (Own / Assigned / All) are evaluated together on every API endpoint and SignalR group.</small>
        </div>
        {hasPerm('roles.Create') && (
          <button type="button" className="btn btn-accent" onClick={startCreate}>
            <i className="bi bi-plus-lg me-1" /> New Custom Role
          </button>
        )}
      </div>

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      <div className="row g-3">
        <div className="col-lg-4">
          <div className="panel">
            <div className="panel-header"><span className="fw-semibold">Roles ({roles.length})</span></div>
            <div className="list-group list-group-flush">
              {roles.map((r) => (
                <div key={r.id} className={`list-group-item ${selected?.id === r.id ? 'bg-light' : ''}`}>
                  <div className="d-flex justify-content-between align-items-start gap-2">
                    <div>
                      <div className="fw-semibold">
                        {r.name} {r.isSystem && <span className="badge text-bg-secondary ms-1">System</span>}
                        <span className={`badge ${scopeBadgeClass(r.dataScope || 'Assigned')} ms-1`}>Scope: {r.dataScope || 'Assigned'}</span>
                      </div>
                      <div className="small text-muted mono">{r.code} · {r.permissions.length} perms · {r.assignedUserCount} user(s)</div>
                    </div>
                  </div>
                  <div className="small text-muted mt-1">{r.description}</div>
                  <div className="d-flex gap-1 mt-2">
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => openRole(r)}>Matrix</button>
                    {hasPerm('roles.Create') && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => cloneRole(r.id)}>Clone</button>}
                    {!r.isSystem && hasPerm('roles.Archive') && (
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => archiveRole(r.id)}>Archive</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="col-lg-8">
          {(isNew || selected) && catalog ? (
            <div className="panel">
              <div className="panel-header">
                <span className="fw-semibold">{isNew ? 'Create Custom Role' : `Edit Matrix — ${selected?.name}`}</span>
                <input className="form-control form-control-sm" style={{ maxWidth: 180 }} placeholder="Filter module..." value={permSearch} onChange={(e) => setPermSearch(e.target.value)} />
              </div>
              <div className="panel-body">
                <div className="row g-2 mb-3">
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold">Code</label>
                    <input className="form-control form-control-sm mono" disabled={!isNew} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="FIELD_SUPERVISOR" />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold">Display Name</label>
                    <input className="form-control form-control-sm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold">Default Data Scope</label>
                    <select
                      className="form-select form-select-sm"
                      disabled={selected?.code === 'SUPER_ADMIN'}
                      value={selected?.code === 'SUPER_ADMIN' ? 'All' : form.dataScope}
                      onChange={(e) => setForm({ ...form, dataScope: e.target.value as 'Own' | 'Assigned' | 'All' })}
                    >
                      <option value="Own">Own (created by user)</option>
                      <option value="Assigned">Assigned (assigned sites/devices)</option>
                      <option value="All">All (see all records)</option>
                    </select>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold">Description</label>
                    <input className="form-control form-control-sm" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                  </div>
                  <div className="col-12">
                    <div className="form-text small">
                      <strong>DataScope guide:</strong> <code>Own</code> = only items this user creates or is directly granted · <code>Assigned</code> = assigned sites/brokers/devices · <code>All</code> = all records across the deployment (including Super Admin&apos;s records) within checked module permissions.
                    </div>
                  </div>
                </div>

                <div className="table-responsive">
                  <table className="table table-bordered table-sm small mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>Module</th>
                        <th>All</th>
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
                              <input type="checkbox" className="form-check-input" checked={allChecked} onChange={(e) => setModuleAll(mod, e.target.checked)} disabled={selected?.code === 'SUPER_ADMIN'} />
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
                                    disabled={selected?.code === 'SUPER_ADMIN'}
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

                <div className="d-flex justify-content-between align-items-center mt-3">
                  <span className="small text-muted">{form.permissions.length} permission(s) selected</span>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-sm btn-light" onClick={() => { setSelected(null); setIsNew(false); }}>Close</button>
                    {selected?.code !== 'SUPER_ADMIN' && (hasPerm('roles.Edit') || hasPerm('roles.Create')) && (
                      <button type="button" className="btn btn-sm btn-accent" onClick={save}>Save Role</button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="panel">
              <div className="panel-body text-center text-muted py-5">
                Select a role on the left to inspect or edit its permission matrix, or create a custom role.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
