import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, formatUtc } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';
import { Pagination, SkeletonTable, useClientPagination } from '../components/UiPrimitives';

interface BrokerOpt { id: number; name: string; connectionState: string; activeSubscriptions: string[]; }

interface ConsoleMsg {
  id?: number;
  brokerId: number;
  topic: string;
  direction: string;
  qos: number;
  retain: boolean;
  payloadRaw: string;
  isValidJson: boolean;
  parseError?: string;
  receivedAtUtc: string;
}

export const MqttConsolePage: React.FC = () => {
  const { hub, hasPerm } = useAuth();
  const [brokerId, setBrokerId] = useState<number>(0);
  const [filter, setFilter] = useState('test/#');
  const [pubTopic, setPubTopic] = useState('test/ping');
  const [pubPayload, setPubPayload] = useState('{"hello":"mqtt"}');
  const [pubQos, setPubQos] = useState(0);
  const [pubRetain, setPubRetain] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pretty, setPretty] = useState(true);
  const [messages, setMessages] = useState<ConsoleMsg[]>([]);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);

  const { data: brokers = [] } = useQuery({ queryKey: ['brokers'], queryFn: () => api.get<BrokerOpt[]>('/api/v1/brokers') });

  useEffect(() => {
    if (!hub || !brokerId) return;
    void hub.invoke('SubscribeBrokerConsole', brokerId).catch(() => {});
    const onMsg = (m: ConsoleMsg) => {
      if (paused || m.brokerId !== brokerId) return;
      setMessages((prev) => [m, ...prev].slice(0, 200));
    };
    hub.on('consoleMessage', onMsg);
    return () => {
      hub.off('consoleMessage', onMsg);
      void hub.invoke('UnsubscribeBrokerConsole', brokerId).catch(() => {});
    };
  }, [hub, brokerId, paused]);

  const subscribe = async () => {
    setBanner(null);
    try {
      const res = await api.post<{ message: string }>('/api/v1/console/subscribe', { brokerId, topicFilter: filter });
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const publish = async () => {
    setBanner(null);
    try {
      const res = await api.post<{ message: string }>('/api/v1/console/publish', {
        brokerId, topic: pubTopic, payload: pubPayload, qos: pubQos, retain: pubRetain,
      });
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  const formatPayload = (raw: string) => {
    if (!pretty) return raw;
    try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
  };

  const downloadDisplay = () => {
    const blob = new Blob([JSON.stringify(messages, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mqtt-console-snapshot-${Date.now()}.json`;
    a.click();
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0">MQTT Explorer</h1>
          <small className="text-muted">Inspect scoped live broker traffic. Publishing is restricted strictly to isolated test topics (<span className="mono">test/*</span>, <span className="mono">sim/*</span>, <span className="mono">sandbox/*</span>).</small>
        </div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPaused((p) => !p)}>{paused ? 'Resume' : 'Pause'}</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPretty((p) => !p)}>{pretty ? 'Raw' : 'Pretty'}</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={downloadDisplay}>Download</button>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setMessages([])} title="Clears screen only; never deletes stored MongoDB history">Clear Display</button>
        </div>
      </div>

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      <div className="row g-3 mb-3">
        <div className="col-lg-6">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Subscribe Filter</span></div>
            <div className="panel-body">
              <div className="mb-2">
                <label className="form-label small fw-semibold">Broker</label>
                <select className="form-select form-select-sm" value={brokerId} onChange={(e) => setBrokerId(Number(e.target.value))}>
                  <option value={0}>— Select authorized broker —</option>
                  {brokers.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.connectionState})</option>)}
                </select>
              </div>
              <div className="input-group input-group-sm">
                <input className="form-control mono" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="devices/+/telemetry" />
                <button type="button" className="btn btn-accent" disabled={!brokerId || !hasPerm('mqtt_console.Subscribe')} onClick={subscribe}>Subscribe</button>
              </div>
            </div>
          </div>
        </div>
        <div className="col-lg-6">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Test Publish (Isolated Only)</span></div>
            <div className="panel-body">
              <div className="row g-2 mb-2">
                <div className="col-7"><input className="form-control form-control-sm mono" value={pubTopic} onChange={(e) => setPubTopic(e.target.value)} placeholder="test/sample" /></div>
                <div className="col-3">
                  <select className="form-select form-select-sm" value={pubQos} onChange={(e) => setPubQos(Number(e.target.value))}>
                    <option value={0}>QoS 0</option><option value={1}>QoS 1</option><option value={2}>QoS 2</option>
                  </select>
                </div>
                <div className="col-2 d-flex align-items-center">
                  <div className="form-check">
                    <input id="pub-ret" type="checkbox" className="form-check-input" checked={pubRetain} onChange={(e) => setPubRetain(e.target.checked)} />
                    <label htmlFor="pub-ret" className="form-check-label small">Ret</label>
                  </div>
                </div>
              </div>
              <textarea rows={2} className="form-control form-control-sm mono mb-2" value={pubPayload} onChange={(e) => setPubPayload(e.target.value)} />
              <button type="button" className="btn btn-sm btn-accent" disabled={!brokerId || !hasPerm('mqtt_console.TestPublish')} onClick={publish}>
                Publish Test Message
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <span className="fw-semibold">Live Stream ({messages.length})</span>
          <small className="text-muted">Clear Display never deletes stored history.</small>
        </div>
        <div className="panel-body">
          {messages.length === 0 ? (
            <div className="text-center text-muted py-4 small">Select a broker and subscribe to observe real incoming MQTT messages.</div>
          ) : (
            messages.map((m, i) => (
              <div key={`${m.id ?? i}-${m.receivedAtUtc}`} className="border rounded p-2 mb-2 bg-light">
                <div className="d-flex justify-content-between align-items-center flex-wrap gap-1 mb-1">
                  <span className="mono fw-semibold small">{m.topic}</span>
                  <div className="d-flex gap-2 align-items-center small text-muted">
                    <span className="badge text-bg-secondary">QoS {m.qos}</span>
                    {m.retain && <span className="badge text-bg-warning">Retained</span>}
                    {!m.isValidJson && <span className="badge text-bg-danger">Invalid JSON</span>}
                    <span>{formatUtc(m.receivedAtUtc)}</span>
                  </div>
                </div>
                <pre className="json-viewer mb-0" style={{ maxHeight: 160 }}>{formatPayload(m.payloadRaw)}</pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export const ReportsPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'alerts' | 'telemetry' | 'messages'>('alerts');
  const [fromUtc, setFromUtc] = useState('');
  const [toUtc, setToUtc] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const { data: alerts = [], isLoading: alertsLoading } = useQuery({
    queryKey: ['alerts'],
    queryFn: () => api.get<{ id: string; ruleName: string; deviceCode: string; severity: string; message: string; status: string; triggeredAtUtc: string; recoveredAtUtc?: string }[]>('/api/v1/alerts'),
    enabled: tab === 'alerts',
  });
  const alertsPg = useClientPagination(alerts, 10);

  const { data: tel, isLoading: telLoading } = useQuery({
    queryKey: ['reports-tel', fromUtc, toUtc, page, pageSize],
    queryFn: () =>
      api.get<{ total: number; items: { id: number; deviceCode: string; topic: string; rawPayload: string; isRetained: boolean; receivedAtUtc: string }[] }>(
        `/api/v1/telemetry?page=${page}&pageSize=${pageSize}${fromUtc ? `&fromUtc=${encodeURIComponent(fromUtc)}` : ''}${toUtc ? `&toUtc=${encodeURIComponent(toUtc)}` : ''}`,
      ),
    enabled: tab === 'telemetry',
  });
  const { data: msgs, isLoading: msgsLoading } = useQuery({
    queryKey: ['reports-msgs', fromUtc, toUtc, page, pageSize],
    queryFn: () =>
      api.get<{ total: number; items: { id: number; direction: string; deviceCode?: string; topic: string; payloadRaw: string; isValidJson: boolean; receivedAtUtc: string }[] }>(
        `/api/v1/reports/messages?page=${page}&pageSize=${pageSize}${fromUtc ? `&fromUtc=${encodeURIComponent(fromUtc)}` : ''}${toUtc ? `&toUtc=${encodeURIComponent(toUtc)}` : ''}`,
      ),
    enabled: tab === 'messages',
  });

  const ackAlert = async (id: string) => {
    await api.post(`/api/v1/alerts/${id}/acknowledge`);
    await qc.invalidateQueries({ queryKey: ['alerts'] });
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0 page-title">Reports &amp; Alerts</h1>
          <small className="text-muted">UTC-backed historical records served directly from MongoDB with spreadsheet-safe CSV exports.</small>
        </div>
        {(hasPerm('telemetry.Export') || hasPerm('reports.Export')) && (
          <div className="d-flex gap-2 flex-wrap">
            <a className="btn btn-sm btn-outline-secondary" href={`/api/v1/reports/export?kind=telemetry&format=json`}>Telemetry JSON</a>
            <a className="btn btn-sm btn-outline-secondary" href={`/api/v1/reports/export?kind=telemetry&format=csv`}>Telemetry CSV</a>
            <a className="btn btn-sm btn-outline-secondary" href={`/api/v1/reports/export?kind=messages&format=csv`}>Messages CSV</a>
          </div>
        )}
      </div>

      <div className="d-flex gap-2 mb-3 flex-wrap align-items-center">
        <button type="button" className={`btn btn-sm ${tab === 'alerts' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => { setTab('alerts'); setPage(1); }}>Alerts</button>
        <button type="button" className={`btn btn-sm ${tab === 'telemetry' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => { setTab('telemetry'); setPage(1); }}>Telemetry History</button>
        <button type="button" className={`btn btn-sm ${tab === 'messages' ? 'btn-accent' : 'btn-outline-secondary'}`} onClick={() => { setTab('messages'); setPage(1); }}>MQTT Messages</button>
        {tab !== 'alerts' && (
          <>
            <input type="datetime-local" className="form-control form-control-sm" style={{ maxWidth: 200 }} value={fromUtc} onChange={(e) => { setFromUtc(e.target.value); setPage(1); }} />
            <input type="datetime-local" className="form-control form-control-sm" style={{ maxWidth: 200 }} value={toUtc} onChange={(e) => { setToUtc(e.target.value); setPage(1); }} />
          </>
        )}
      </div>

      <div className="panel">
        {tab === 'alerts' && (alertsLoading ? <SkeletonTable rows={6} cols={7} /> : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead><tr><th>Device</th><th>Rule</th><th>Severity</th><th>Message</th><th>Status</th><th>Triggered</th><th></th></tr></thead>
                <tbody>
                  {alertsPg.pageItems.length === 0 ? <tr><td colSpan={7} className="text-center text-muted py-5">No alerts recorded.</td></tr> : alertsPg.pageItems.map((a) => (
                    <tr key={a.id}>
                      <td className="mono fw-semibold">{a.deviceCode}</td>
                      <td>{a.ruleName}</td>
                      <td><StatusBadge state={a.severity} /></td>
                      <td className="small">{a.message}</td>
                      <td><StatusBadge state={a.status} /></td>
                      <td className="small text-muted">{formatUtc(a.triggeredAtUtc)}</td>
                      <td className="text-end">
                        {a.status === 'Active' && hasPerm('reports.Edit') && (
                          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => ackAlert(a.id)}>Acknowledge</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={alertsPg.page} pageSize={alertsPg.pageSize} total={alertsPg.total} onPageChange={alertsPg.setPage} onPageSizeChange={alertsPg.setPageSize} />
          </>
        ))}
        {tab === 'telemetry' && (telLoading ? <SkeletonTable rows={8} cols={5} /> : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead><tr><th>Received (UTC)</th><th>Device</th><th>Topic</th><th>Retained</th><th>Payload</th></tr></thead>
                <tbody>
                  {(tel?.items ?? []).length === 0 ? <tr><td colSpan={5} className="text-center text-muted py-5">No telemetry history found.</td></tr> : (tel?.items ?? []).map((t) => (
                    <tr key={t.id}>
                      <td className="small text-nowrap">{formatUtc(t.receivedAtUtc)}</td>
                      <td className="mono fw-semibold">{t.deviceCode}</td>
                      <td className="mono small">{t.topic}</td>
                      <td>{t.isRetained ? 'Yes' : 'No'}</td>
                      <td className="mono small text-truncate" style={{ maxWidth: 380 }}>{t.rawPayload}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={tel?.total ?? 0} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
          </>
        ))}
        {tab === 'messages' && (msgsLoading ? <SkeletonTable rows={8} cols={5} /> : (
          <>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead><tr><th>Received (UTC)</th><th>Dir</th><th>Topic</th><th>Valid</th><th>Payload</th></tr></thead>
                <tbody>
                  {(msgs?.items ?? []).length === 0 ? <tr><td colSpan={5} className="text-center text-muted py-5">No message history found.</td></tr> : (msgs?.items ?? []).map((m) => (
                    <tr key={m.id}>
                      <td className="small text-nowrap">{formatUtc(m.receivedAtUtc)}</td>
                      <td>{m.direction}</td>
                      <td className="mono small">{m.topic}</td>
                      <td>{m.isValidJson ? 'JSON' : <span className="text-danger">Invalid</span>}</td>
                      <td className="mono small text-truncate" style={{ maxWidth: 380 }}>{m.payloadRaw}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={msgs?.total ?? 0} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
          </>
        ))}
      </div>
    </div>
  );
};
