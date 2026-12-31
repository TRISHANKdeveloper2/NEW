import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatRelative } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';
import { PageHeader, Pagination, SkeletonForm, SkeletonTable, useClientPagination } from '../components/UiPrimitives';

interface BrokerDto {
  id: number;
  name: string;
  siteId?: string | null;
  host: string;
  port: number;
  clientId: string;
  protocolVersion: string;
  transport: string;
  webSocketPath?: string | null;
  useTls: boolean;
  allowUntrustedCerts: boolean;
  validateHostname: boolean;
  hasCaCertificate: boolean;
  username?: string | null;
  hasPassword: boolean;
  credentialRequiresReentry: boolean;
  credentialError?: string | null;
  keepAliveSeconds: number;
  connectTimeoutSeconds: number;
  cleanStart: boolean;
  isActive: boolean;
  verifiedPrivateTlsAcl: boolean;
  connectionState: string;
  lastConnectedUtc?: string | null;
  lastDisconnectReason?: string | null;
  lastActivityUtc?: string | null;
  nextRetryUtc?: string | null;
  activeSubscriptions: string[];
  deviceCount: number;
}

interface SiteDto { id: string; name: string; code: string; }

const emptyForm = {
  name: '',
  siteId: '',
  host: '',
  port: 8883,
  clientId: '',
  protocolVersion: 'V311',
  transport: 'Tcp',
  webSocketPath: '/mqtt',
  useTls: true,
  allowUntrustedCerts: false,
  validateHostname: true,
  caCertificatePem: '',
  username: '',
  password: '',
  keepAliveSeconds: 60,
  connectTimeoutSeconds: 15,
  cleanStart: true,
  isActive: true,
  verifiedPrivateTlsAcl: false,
};

export const BrokersPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);

  const { data: brokers = [], isLoading } = useQuery({
    queryKey: ['brokers'],
    queryFn: () => api.get<BrokerDto[]>('/api/v1/brokers'),
    refetchInterval: 10000,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return brokers;
    return brokers.filter((b) => `${b.name} ${b.host} ${b.clientId}`.toLowerCase().includes(q));
  }, [brokers, search]);

  const pg = useClientPagination(filtered, 10);

  const action = async (id: number, verb: 'test' | 'connect' | 'disconnect' | 'archive') => {
    setBanner(null);
    try {
      if (verb === 'test') {
        const res = await api.post<{ success: boolean; errorCategory: string; message: string; latencyMs: number }>(`/api/v1/brokers/${id}/test`);
        setBanner({
          type: res.success ? 'success' : 'danger',
          text: `[${res.errorCategory}] ${res.message} (${res.latencyMs}ms)`,
        });
      } else if (verb === 'archive') {
        if (!window.confirm('Archive this broker and disconnect its live client?')) return;
        await api.del(`/api/v1/brokers/${id}`);
        setBanner({ type: 'info', text: 'Broker archived.' });
      } else {
        await api.post(`/api/v1/brokers/${id}/${verb}`);
        setBanner({ type: 'info', text: `Broker ${verb} requested.` });
      }
      await qc.invalidateQueries({ queryKey: ['brokers'] });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  return (
    <div>
      <PageHeader
        title="Broker Master"
        subtitle="Manage real MQTT endpoints (Eclipse Mosquitto, managed TLS brokers, on-premises gateways). Passwords are encrypted at rest and never returned."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Broker Master' }]}
        actions={
          hasPerm('brokers.Create') && (
            <Link to="/brokers/new" className="btn btn-sm btn-accent">
              <i className="bi bi-plus-lg me-1" /> Add Real Broker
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
            placeholder="Search broker name, hostname, or client ID..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); pg.setPage(1); }}
          />
        </div>
      </div>

      <div className="panel">
        {isLoading ? (
          <SkeletonTable rows={5} cols={7} />
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead>
                  <tr>
                    <th>Broker</th>
                    <th>Endpoint</th>
                    <th>Security</th>
                    <th>State</th>
                    <th>Devices</th>
                    <th>Last Activity</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="text-center py-5 text-muted">
                        No brokers configured yet. Click <strong>Add Real Broker</strong> to start ingesting telemetry.
                      </td>
                    </tr>
                  ) : (
                    pg.pageItems.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <div className="fw-semibold">{b.name}</div>
                          <div className="small text-muted mono">{b.clientId}</div>
                        </td>
                        <td className="mono small">
                          {b.transport === 'WebSocket' ? (b.useTls ? 'wss://' : 'ws://') : (b.useTls ? 'mqtts://' : 'mqtt://')}
                          {b.host}:{b.port}
                        </td>
                        <td>
                          {b.useTls ? <span className="badge text-bg-success-subtle text-success border border-success-subtle">TLS</span> : <span className="badge text-bg-warning-subtle text-warning border">Plain</span>}
                          {b.verifiedPrivateTlsAcl && <span className="badge text-bg-light border ms-1">ACL OK</span>}
                          {b.credentialRequiresReentry && <span className="badge text-bg-danger ms-1">Re-enter Creds</span>}
                        </td>
                        <td>
                          <StatusBadge state={b.connectionState} />
                          {b.lastDisconnectReason && (
                            <div className="text-danger small text-truncate" style={{ maxWidth: 200 }} title={b.lastDisconnectReason}>
                              {b.lastDisconnectReason}
                            </div>
                          )}
                        </td>
                        <td><span className="badge text-bg-light border">{b.deviceCount}</span></td>
                        <td className="small text-muted">{formatRelative(b.lastActivityUtc)}</td>
                        <td className="text-end text-nowrap">
                          {hasPerm('brokers.Connect') && (
                            <>
                              <button type="button" className="btn btn-sm btn-outline-secondary me-1" onClick={() => action(b.id, 'test')} title="Test with temp client ID">
                                Test
                              </button>
                              {b.connectionState === 'Connected' ? (
                                <button type="button" className="btn btn-sm btn-outline-warning me-1" onClick={() => action(b.id, 'disconnect')}>Disconnect</button>
                              ) : (
                                <button type="button" className="btn btn-sm btn-outline-success me-1" onClick={() => action(b.id, 'connect')}>Connect</button>
                              )}
                            </>
                          )}
                          {hasPerm('brokers.Edit') && (
                            <Link to={`/brokers/${b.id}/edit`} className="btn btn-sm btn-outline-primary me-1">
                              <i className="bi bi-pencil me-1" /> Edit
                            </Link>
                          )}
                          {hasPerm('brokers.Archive') && (
                            <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Archive broker ${b.name}`} title={`Archive ${b.name}`} onClick={() => action(b.id, 'archive')}>
                              <i className="bi bi-archive" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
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

export const BrokerFormPage: React.FC = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasPerm } = useAuth();

  const [form, setForm] = useState({ ...emptyForm });
  const [testResult, setTestResult] = useState<{ success: boolean; errorCategory: string; message: string; latencyMs: number } | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: existing, isLoading } = useQuery({
    queryKey: ['broker', id],
    queryFn: () => api.get<BrokerDto>(`/api/v1/brokers/${id}`),
    enabled: isEdit,
  });
  const { data: sites = [] } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<SiteDto[]>('/api/v1/sites'),
    enabled: hasPerm('sites.View'),
  });

  useEffect(() => {
    if (!existing) return;
    setForm({
      ...emptyForm,
      name: existing.name,
      siteId: existing.siteId ?? '',
      host: existing.host,
      port: existing.port,
      clientId: existing.clientId,
      protocolVersion: existing.protocolVersion,
      transport: existing.transport,
      webSocketPath: existing.webSocketPath ?? '/mqtt',
      useTls: existing.useTls,
      allowUntrustedCerts: existing.allowUntrustedCerts,
      validateHostname: existing.validateHostname,
      username: existing.username ?? '',
      password: '',
      keepAliveSeconds: existing.keepAliveSeconds,
      connectTimeoutSeconds: existing.connectTimeoutSeconds,
      cleanStart: existing.cleanStart,
      isActive: existing.isActive,
      verifiedPrivateTlsAcl: existing.verifiedPrivateTlsAcl,
    });
  }, [existing]);

  const runDraftTest = async () => {
    setBusy(true);
    setTestResult(null);
    try {
      const res = await api.post<typeof testResult>('/api/v1/brokers/test-draft', {
        ...form,
        siteId: form.siteId || null,
        password: form.password || null,
        caCertificatePem: form.caCertificatePem || null,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({ success: false, errorCategory: 'RequestError', message: (err as ApiError).detail, latencyMs: 0 });
    } finally {
      setBusy(false);
    }
  };

  const saveBroker = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const payload = {
        ...form,
        siteId: form.siteId || null,
        password: form.password || null,
        caCertificatePem: form.caCertificatePem || null,
      };
      if (isEdit) {
        await api.put(`/api/v1/brokers/${id}`, payload);
      } else {
        await api.post('/api/v1/brokers', payload);
      }
      await qc.invalidateQueries({ queryKey: ['brokers'] });
      navigate('/brokers');
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={isEdit ? `Edit Broker — ${existing?.name ?? ''}` : 'Add Real MQTT Broker'}
        subtitle="Configure TLS-secured MQTT connection settings. Test before saving without disturbing live clients."
        breadcrumbs={[
          { label: 'Dashboard', to: '/' },
          { label: 'Broker Master', to: '/brokers' },
          { label: isEdit ? 'Edit Broker' : 'New Broker' },
        ]}
        backTo="/brokers"
        backLabel="Back to Brokers"
      />

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      {isEdit && isLoading ? (
        <SkeletonForm fields={8} />
      ) : (
        <form onSubmit={saveBroker} className="panel">
          <div className="panel-header"><span className="fw-semibold">Broker Endpoint &amp; Security</span></div>
          <div className="panel-body">
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Broker Name *</label>
                <input className="form-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Farm A Private Mosquitto" />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Site</label>
                <select className="form-select" value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })}>
                  <option value="">Unassigned (Admin only)</option>
                  {sites.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Client ID</label>
                <input className="form-control mono" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} placeholder="auto-generated if blank" />
              </div>

              <div className="col-md-5">
                <label className="form-label small fw-semibold">Hostname or IP *</label>
                <input className="form-control mono" required value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="mqtt.example.com" />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold">Port *</label>
                <input type="number" className="form-control mono" required value={form.port} onChange={(e) => setForm({ ...form, port: Number(e.target.value) })} />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold">MQTT Version</label>
                <select className="form-select" value={form.protocolVersion} onChange={(e) => setForm({ ...form, protocolVersion: e.target.value })}>
                  <option value="V311">3.1.1</option>
                  <option value="V500">5.0</option>
                </select>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Transport</label>
                <select className="form-select" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value })}>
                  <option value="Tcp">TCP / TLS</option>
                  <option value="WebSocket">WebSocket (ws/wss)</option>
                </select>
              </div>

              {form.transport === 'WebSocket' && (
                <div className="col-md-4">
                  <label className="form-label small fw-semibold">WebSocket Path</label>
                  <input className="form-control mono" value={form.webSocketPath} onChange={(e) => setForm({ ...form, webSocketPath: e.target.value })} />
                </div>
              )}

              <div className="col-md-4">
                <label className="form-label small fw-semibold">Application Username</label>
                <input className="form-control" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="iotdm-server" />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">
                  Password {isEdit && <span className="text-muted fw-normal">(blank keeps saved)</span>}
                </label>
                <input type="password" className="form-control" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </div>
              <div className="col-md-4 d-flex flex-column justify-content-center gap-1 pt-2">
                <div className="form-check form-switch">
                  <input id="brk-tls" type="checkbox" className="form-check-input" checked={form.useTls} onChange={(e) => setForm({ ...form, useTls: e.target.checked })} />
                  <label htmlFor="brk-tls" className="form-check-label small fw-semibold">Enable TLS encryption</label>
                </div>
                <div className="form-check form-switch">
                  <input id="brk-acl" type="checkbox" className="form-check-input" checked={form.verifiedPrivateTlsAcl} onChange={(e) => setForm({ ...form, verifiedPrivateTlsAcl: e.target.checked })} />
                  <label htmlFor="brk-acl" className="form-check-label small">Private broker TLS + ACLs verified (safety gate)</label>
                </div>
              </div>

              <div className="col-md-6">
                <label className="form-label small fw-semibold">Custom CA Certificate PEM (optional)</label>
                <textarea rows={3} className="form-control mono" value={form.caCertificatePem} onChange={(e) => setForm({ ...form, caCertificatePem: e.target.value })} placeholder="-----BEGIN CERTIFICATE-----" />
              </div>
              <div className="col-md-6">
                <div className="row g-2">
                  <div className="col-4">
                    <label className="form-label small">Keep-Alive (s)</label>
                    <input type="number" className="form-control" value={form.keepAliveSeconds} onChange={(e) => setForm({ ...form, keepAliveSeconds: Number(e.target.value) })} />
                  </div>
                  <div className="col-4">
                    <label className="form-label small">Timeout (s)</label>
                    <input type="number" className="form-control" value={form.connectTimeoutSeconds} onChange={(e) => setForm({ ...form, connectTimeoutSeconds: Number(e.target.value) })} />
                  </div>
                  <div className="col-4 d-flex align-items-end pb-2">
                    <div className="form-check">
                      <input id="brk-active" type="checkbox" className="form-check-input" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                      <label htmlFor="brk-active" className="form-check-label small">Active</label>
                    </div>
                  </div>
                </div>
                {testResult && (
                  <div className={`alert alert-${testResult.success ? 'success' : 'danger'} small mt-2 py-2 mb-0`}>
                    <strong>{testResult.errorCategory}:</strong> {testResult.message} ({testResult.latencyMs}ms)
                  </div>
                )}
              </div>
            </div>

            <div className="d-flex justify-content-end gap-2 mt-4 pt-3 border-top">
              <button type="button" className="btn btn-outline-secondary" onClick={runDraftTest} disabled={busy || !form.host}>
                <i className="bi bi-plug me-1" /> Test Connection
              </button>
              <Link to="/brokers" className="btn btn-light">Cancel</Link>
              <button type="submit" className="btn btn-accent" disabled={busy}>
                {busy && <span className="spinner-border spinner-border-sm me-2" role="status" />}
                {isEdit ? 'Save Changes' : 'Create Broker'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
