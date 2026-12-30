import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { api, ApiError, formatRelative, formatUtc } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend);

interface DeviceDetailResp {
  device: {
    id: number;
    deviceCode: string;
    name: string;
    siteName?: string | null;
    deviceTypeName: string;
    brokerId: number;
    brokerName?: string | null;
    brokerTls: boolean;
    isSimulated?: boolean;
    telemetryTopic: string;
    commandTopic?: string | null;
    statusTopic?: string | null;
    ackTopic?: string | null;
    allowCommands: boolean;
    equipmentReady: boolean;
    permittedCommands: string[];
    mappings: Record<string, string>;
    units: Record<string, string>;
    availabilityState: string;
    operationalState?: string | null;
    hasFault: boolean;
    faultCode?: string | null;
    lastSeenUtc?: string | null;
    lastMessageWasRetained: boolean;
    lastRawPayload?: string | null;
    lastMappedValues?: Record<string, unknown> | null;
  };
  brokerConnection?: {
    id: number;
    name: string;
    host: string;
    port: number;
    useTls: boolean;
    connectionState: string;
  } | null;
  diagnostics: {
    lastMqttActivityUtc?: string | null;
    lastMatchedTopic?: string | null;
    lastIdentifierMismatch?: string | null;
    lastParseError?: string | null;
    lastValidTelemetryUtc?: string | null;
    lastHeartbeatUtc?: string | null;
    freshnessSeconds?: number | null;
    lastMessageWasRetained: boolean;
    lastMessageRaw?: string | null;
  };
}

interface TelemetryRow {
  id: number;
  values: Record<string, unknown>;
  rawPayload: string;
  isRetained: boolean;
  receivedAtUtc: string;
  deviceTimestampUtc?: string | null;
}

interface CommandRow {
  id: number;
  commandId: string;
  command: string;
  status: string;
  ackStatus?: string | null;
  ackReportedPumpStatus?: string | null;
  errorMessage?: string | null;
  lateAckReceived: boolean;
  lateAckAtUtc?: string | null;
  requestedByUsername: string;
  requestedAtUtc: string;
  acknowledgedAtUtc?: string | null;
}

interface StatusRow {
  id: number;
  previousState: string;
  newState: string;
  operationalState?: string | null;
  reason: string;
  changedAtUtc: string;
}

export const DeviceDetailPage: React.FC = () => {
  const { id } = useParams();
  const deviceId = Number(id);
  const { hub, hasPerm } = useAuth();
  const qc = useQueryClient();
  const [confirmCmd, setConfirmCmd] = useState<string | null>(null);
  const [confirmCode, setConfirmCode] = useState('');
  const [cmdBanner, setCmdBanner] = useState<{ type: 'success' | 'danger' | 'warning'; text: string } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['device', deviceId],
    queryFn: () => api.get<DeviceDetailResp>(`/api/v1/devices/${deviceId}`),
    enabled: Number.isFinite(deviceId),
    refetchInterval: 10000,
  });

  const { data: telResp } = useQuery({
    queryKey: ['telemetry', deviceId],
    queryFn: () => api.get<{ items: TelemetryRow[] }>(`/api/v1/telemetry?deviceId=${deviceId}&pageSize=30`),
    enabled: Number.isFinite(deviceId) && hasPerm('telemetry.View'),
    refetchInterval: 10000,
  });

  const { data: cmdResp } = useQuery({
    queryKey: ['commands', deviceId],
    queryFn: () => api.get<{ items: CommandRow[] }>(`/api/v1/commands?deviceId=${deviceId}&pageSize=20`),
    enabled: Number.isFinite(deviceId) && hasPerm('commands.View'),
    refetchInterval: 5000,
  });

  const { data: statusHist = [] } = useQuery({
    queryKey: ['status-history', deviceId],
    queryFn: () => api.get<StatusRow[]>(`/api/v1/devices/${deviceId}/status-history`),
    enabled: Number.isFinite(deviceId),
  });

  useEffect(() => {
    if (!hub || !Number.isFinite(deviceId)) return;
    const onLive = (evt: { deviceId?: number }) => {
      if (evt.deviceId === deviceId) {
        void qc.invalidateQueries({ queryKey: ['device', deviceId] });
        void qc.invalidateQueries({ queryKey: ['telemetry', deviceId] });
        void qc.invalidateQueries({ queryKey: ['commands', deviceId] });
      }
    };
    hub.on('telemetryUpdated', onLive);
    hub.on('deviceStatusUpdated', onLive);
    hub.on('commandUpdated', onLive);
    return () => {
      hub.off('telemetryUpdated', onLive);
      hub.off('deviceStatusUpdated', onLive);
      hub.off('commandUpdated', onLive);
    };
  }, [hub, deviceId, qc]);

  const sendCommand = async (cmd: string) => {
    if (!data) return;
    setCmdBanner(null);
    try {
      const res = await api.post<CommandRow>('/api/v1/commands', {
        deviceId,
        command: cmd,
        explicitConfirmation: true,
        confirmDeviceCode: confirmCode.trim(),
        idempotencyKey: `${deviceId}-${cmd}-${Date.now()}`,
      });
      setConfirmCmd(null);
      setConfirmCode('');
      setCmdBanner({
        type: 'warning',
        text: `Command ${cmd} published (ID ${res.commandId}). Awaiting real device acknowledgement — operational state will NOT change until confirmed.`,
      });
      await qc.invalidateQueries({ queryKey: ['commands', deviceId] });
    } catch (err) {
      setCmdBanner({ type: 'danger', text: (err as ApiError).detail });
    }
  };

  if (isLoading) return <div className="alert alert-light border">Loading device details...</div>;
  if (error || !data) return <div className="alert alert-danger">Device not found or access denied.</div>;

  const { device, diagnostics, brokerConnection } = data;
  const rows = [...(telResp?.items ?? [])].reverse();
  const numericKeys = Array.from(
    new Set(
      rows.flatMap((r) =>
        Object.entries(r.values)
          .filter(([, v]) => typeof v === 'number')
          .map(([k]) => k),
      ),
    ),
  ).slice(0, 4);

  const palette = ['#0d9488', '#2563eb', '#d97706', '#be123c'];
  const chartData = {
    labels: rows.map((r) => new Date(r.receivedAtUtc).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })),
    datasets: numericKeys.map((key, idx) => ({
      label: `${key}${device.units[key] ? ` (${device.units[key]})` : ''}`,
      data: rows.map((r) => (typeof r.values[key] === 'number' ? (r.values[key] as number) : null)),
      borderColor: palette[idx % palette.length],
      backgroundColor: palette[idx % palette.length],
      tension: 0.25,
      pointRadius: 2,
    })),
  };

  const canCmd = (cmd: string) => {
    if (!device.allowCommands) return false;
    if (cmd === 'START' || cmd === 'ON') return hasPerm('commands.Start');
    if (cmd === 'STOP' || cmd === 'OFF') return hasPerm('commands.Stop');
    if (cmd === 'RESET_FAULT') return hasPerm('commands.ResetFault');
    return false;
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <Link to="/devices" className="small text-decoration-none text-muted">&larr; Back to Devices</Link>
          <h1 className="h4 fw-bold mb-1 mt-1">
            <span className="mono">{device.deviceCode}</span> — {device.name}
          </h1>
          <div className="d-flex flex-wrap gap-2 align-items-center">
            <StatusBadge state={device.availabilityState} />
            {device.operationalState && <StatusBadge state={device.operationalState} />}
            {device.hasFault && <StatusBadge state="Fault" label={device.faultCode ?? 'Fault'} />}
            {device.lastMessageWasRetained && <span className="badge text-bg-warning">Last reading retained</span>}
            {device.isSimulated && (
              <>
                <span className="badge text-bg-info">Simulated (Bench)</span>
                <a href="/virtual-device.html" target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-info py-0">
                  Open Virtual ESP32 ↗
                </a>
              </>
            )}
            <span className="text-muted small">{device.deviceTypeName} · {device.siteName ?? 'Unassigned Site'}</span>
          </div>
        </div>
        {hasPerm('telemetry.Export') && (
          <div className="d-flex gap-2">
            <a className="btn btn-sm btn-outline-secondary" href={`/api/v1/reports/export?kind=telemetry&format=json&deviceId=${deviceId}`}>Export JSON</a>
            <a className="btn btn-sm btn-outline-secondary" href={`/api/v1/reports/export?kind=telemetry&format=csv&deviceId=${deviceId}`}>Export CSV</a>
          </div>
        )}
      </div>

      {cmdBanner && <div className={`alert alert-${cmdBanner.type} small py-2`}>{cmdBanner.text}</div>}

      {/* Current sensor reading cards */}
      <div className="row g-3 mb-3">
        {device.lastMappedValues && Object.keys(device.lastMappedValues).length > 0 ? (
          Object.entries(device.lastMappedValues).map(([k, v]) => (
            <div key={k} className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">{k}</div>
                <div className="kpi-value fs-4">
                  {v === null ? <span className="text-muted">null</span> : String(v)}
                  {device.units[k] && <span className="fs-6 fw-normal text-muted ms-1">{device.units[k]}</span>}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="col-12">
            <div className="alert alert-light border text-muted small mb-0">
              No telemetry readings received yet. Last seen: {formatRelative(device.lastSeenUtc)}.
            </div>
          </div>
        )}
      </div>

      {/* Controls — only rendered if device allows commands AND user holds permission */}
      {device.allowCommands && device.permittedCommands.some(canCmd) && (
        <div className="panel mb-3">
          <div className="panel-header">
            <span className="fw-semibold">Safety-Gated Controls</span>
            <small className="text-muted">Requires private TLS broker, verified ACLs, fresh status, and explicit target confirmation.</small>
          </div>
          <div className="panel-body">
            <div className="d-flex flex-wrap gap-2">
              {device.permittedCommands.filter(canCmd).map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  className={`btn btn-sm ${cmd === 'STOP' ? 'btn-outline-danger' : cmd === 'START' ? 'btn-accent' : 'btn-outline-warning'}`}
                  onClick={() => { setConfirmCmd(cmd); setConfirmCode(''); }}
                >
                  {cmd}
                </button>
              ))}
            </div>
            {confirmCmd && (
              <div className="mt-3 p-3 rounded border bg-warning-subtle">
                <div className="small fw-semibold mb-2">
                  Confirm command <span className="mono">{confirmCmd}</span> — type <span className="mono">{device.deviceCode}</span> to confirm target equipment:
                </div>
                <div className="d-flex gap-2 flex-wrap">
                  <input className="form-control form-control-sm mono" style={{ maxWidth: 220 }} value={confirmCode} onChange={(e) => setConfirmCode(e.target.value)} placeholder={device.deviceCode} />
                  <button type="button" className="btn btn-sm btn-danger" disabled={confirmCode.trim() !== device.deviceCode} onClick={() => sendCommand(confirmCmd)}>
                    Issue {confirmCmd}
                  </button>
                  <button type="button" className="btn btn-sm btn-light" onClick={() => setConfirmCmd(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="row g-3 mb-3">
        <div className="col-lg-8">
          <div className="panel h-100">
            <div className="panel-header">
              <span className="fw-semibold">Live Sensor Trends</span>
              <small className="text-muted">Last {rows.length} readings</small>
            </div>
            <div className="panel-body">
              {numericKeys.length === 0 ? (
                <div className="text-center text-muted py-5 small">Waiting for numeric telemetry series...</div>
              ) : (
                <div style={{ height: 260 }}>
                  <Line data={chartData} options={{ responsive: true, maintainAspectRatio: false }} />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="col-lg-4">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Connection Diagnostics</span></div>
            <div className="panel-body small">
              <div><strong>Broker:</strong> {brokerConnection ? `${brokerConnection.name} (${brokerConnection.connectionState})` : '—'}</div>
              <div><strong>Telemetry Topic:</strong> <span className="mono">{device.telemetryTopic}</span></div>
              <div><strong>Matched Topic:</strong> <span className="mono">{diagnostics.lastMatchedTopic ?? '—'}</span></div>
              <div><strong>Last Live Heartbeat:</strong> {formatUtc(diagnostics.lastHeartbeatUtc)}</div>
              <div><strong>Freshness:</strong> {diagnostics.freshnessSeconds != null ? `${diagnostics.freshnessSeconds}s` : '—'}</div>
              {diagnostics.lastIdentifierMismatch && <div className="alert alert-danger py-1 px-2 mt-2 mb-1">{diagnostics.lastIdentifierMismatch}</div>}
              {diagnostics.lastParseError && <div className="alert alert-warning py-1 px-2 mt-2 mb-1">{diagnostics.lastParseError}</div>}
              <div className="mt-2 fw-semibold">Last Raw JSON</div>
              <pre className="json-viewer mt-1 mb-0">{device.lastRawPayload ?? '(no payload yet)'}</pre>
            </div>
          </div>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-lg-7">
          <div className="panel">
            <div className="panel-header"><span className="fw-semibold">Command History</span></div>
            <div className="table-responsive">
              <table className="table table-iot">
                <thead>
                  <tr><th>Command</th><th>Status</th><th>Ack</th><th>Operator</th><th>Time</th></tr>
                </thead>
                <tbody>
                  {(cmdResp?.items ?? []).length === 0 ? (
                    <tr><td colSpan={5} className="text-center text-muted py-3">No commands recorded.</td></tr>
                  ) : (
                    (cmdResp?.items ?? []).map((c) => (
                      <tr key={c.id}>
                        <td><span className="mono fw-semibold">{c.command}</span></td>
                        <td>
                          <StatusBadge state={c.status} />
                          {c.lateAckReceived && <span className="badge text-bg-warning ms-1">Late ACK</span>}
                        </td>
                        <td className="small">{c.ackStatus ?? c.errorMessage ?? '—'}</td>
                        <td className="small">{c.requestedByUsername}</td>
                        <td className="small text-muted">{formatRelative(c.requestedAtUtc)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="col-lg-5">
          <div className="panel">
            <div className="panel-header"><span className="fw-semibold">Status Timeline</span></div>
            <div className="table-responsive">
              <table className="table table-iot">
                <thead><tr><th>Transition</th><th>Reason</th><th>Time</th></tr></thead>
                <tbody>
                  {statusHist.length === 0 ? (
                    <tr><td colSpan={3} className="text-center text-muted py-3">No transitions yet.</td></tr>
                  ) : (
                    statusHist.slice(0, 12).map((h) => (
                      <tr key={h.id}>
                        <td className="small text-nowrap">{h.previousState} &rarr; <strong>{h.newState}</strong></td>
                        <td className="small text-muted">{h.reason}</td>
                        <td className="small text-muted text-nowrap">{formatRelative(h.changedAtUtc)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
