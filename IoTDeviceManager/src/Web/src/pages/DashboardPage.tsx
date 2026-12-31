import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { api, formatRelative } from '../api';
import { useAuth } from '../auth';
import { StatusBadge } from '../components/StatusBadge';
import { SkeletonKpiRow, SkeletonTable } from '../components/UiPrimitives';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

interface DashboardData {
  totals: {
    brokersTotal: number;
    brokersConnected: number;
    devicesTotal: number;
    devicesOnline: number;
    devicesOffline: number;
    devicesStale: number;
    devicesUnknown: number;
    pumpsRunning: number;
    pumpsStopped: number;
    faultsActive: number;
    messagesInbound24h: number;
    messagesOutbound24h: number;
  };
  messageRateSeries: { hourUtc: string; count: number }[];
  latestAlerts: {
    id: string;
    ruleName: string;
    deviceCode: string;
    severity: string;
    message: string;
    status: string;
    triggeredAtUtc: string;
  }[];
  recentDevices: {
    id: number;
    deviceCode: string;
    name: string;
    siteId?: string;
    deviceTypeName: string;
    availabilityState: string;
    operationalState?: string;
    hasFault: boolean;
    faultCode?: string;
    lastSeenUtc?: string;
    lastMessageWasRetained: boolean;
  }[];
  runtimeHealth: {
    ingestionEnabled: boolean;
    realCommandsEnabled: boolean;
    simulatorsEnabled: boolean;
    queueDepth: number;
    queueCapacity: number;
  };
}

interface SiteOption {
  id: string;
  name: string;
  code: string;
}

export const DashboardPage: React.FC = () => {
  const { hub, hasPerm, preferences } = useAuth();
  const qc = useQueryClient();
  const [siteId, setSiteId] = useState('');

  const { data: sites } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<SiteOption[]>('/api/v1/sites'),
    enabled: hasPerm('sites.View'),
  });

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard', siteId],
    queryFn: () => api.get<DashboardData>(`/api/v1/dashboard${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`),
    refetchInterval: 15000,
  });

  // Live SignalR updates with snapshot recovery
  useEffect(() => {
    if (!hub) return;
    const onUpdate = () => {
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    };
    hub.on('telemetryUpdated', onUpdate);
    hub.on('deviceStatusUpdated', onUpdate);
    hub.on('brokerStatusUpdated', onUpdate);
    hub.on('alertRaised', onUpdate);
    hub.onreconnected(onUpdate);
    return () => {
      hub.off('telemetryUpdated', onUpdate);
      hub.off('deviceStatusUpdated', onUpdate);
      hub.off('brokerStatusUpdated', onUpdate);
      hub.off('alertRaised', onUpdate);
    };
  }, [hub, qc]);

  const accentColor =
    (typeof window !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue('--iot-accent').trim()
      : '') || '#2f7d12';

  const chartData = {
    labels: (data?.messageRateSeries ?? []).map((p) =>
      new Date(p.hourUtc).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
    ),
    datasets: [
      {
        label: 'MQTT Messages / Hour',
        data: (data?.messageRateSeries ?? []).map((p) => p.count),
        backgroundColor: accentColor,
        borderRadius: 6,
      },
    ],
  };

  void preferences;

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h4 fw-bold mb-0 page-title">Operations Dashboard</h1>
          <small className="text-muted">Live scoped view of real brokers, physical devices, and verified telemetry.</small>
        </div>
        <div className="d-flex align-items-center gap-2">
          {sites && sites.length > 0 && (
            <select
              className="form-select form-select-sm"
              style={{ width: 200 }}
              aria-label="Filter by site"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
            >
              <option value="">All Assigned Sites</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => refetch()}>
            <i className="bi bi-arrow-clockwise me-1" /> Refresh
          </button>
        </div>
      </div>

      {isLoading && (
        <>
          <SkeletonKpiRow count={6} />
          <div className="panel mb-3"><div className="panel-body"><SkeletonTable rows={5} cols={6} /></div></div>
        </>
      )}
      {error && <div className="alert alert-danger">Could not load dashboard metrics. Check your connection or permissions.</div>}

      {data && (
        <>
          <div className="row g-3 mb-3">
            <div className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">Active Brokers</div>
                <div className="kpi-value">
                  {data.totals.brokersConnected}
                  <span className="fs-6 fw-normal text-muted"> / {data.totals.brokersTotal}</span>
                </div>
              </div>
            </div>
            <div className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">Online Devices</div>
                <div className="kpi-value text-success">{data.totals.devicesOnline}</div>
                <small className="text-muted">{data.totals.devicesTotal} total assigned</small>
              </div>
            </div>
            <div className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">Offline / Stale</div>
                <div className="kpi-value text-danger">
                  {data.totals.devicesOffline}
                  <span className="fs-6 fw-normal text-warning"> / {data.totals.devicesStale}</span>
                </div>
              </div>
            </div>
            <div className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">Unknown / Waiting</div>
                <div className="kpi-value text-secondary">{data.totals.devicesUnknown}</div>
              </div>
            </div>
            <div className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">Pumps ON / OFF</div>
                <div className="kpi-value">
                  {data.totals.pumpsRunning}
                  <span className="fs-6 fw-normal text-muted"> / {data.totals.pumpsStopped}</span>
                </div>
              </div>
            </div>
            <div className="col-6 col-md-4 col-xl-2">
              <div className="kpi-card">
                <div className="kpi-label">Traffic (24h)</div>
                <div className="kpi-value">{data.totals.messagesInbound24h + data.totals.messagesOutbound24h}</div>
                <small className="text-muted">
                  {data.totals.messagesInbound24h} in · {data.totals.messagesOutbound24h} out
                </small>
              </div>
            </div>
          </div>

          <div className="row g-3 mb-3">
            <div className="col-lg-8">
              <div className="panel h-100">
                <div className="panel-header">
                  <span className="fw-semibold">Message Rate (Last 24h)</span>
                  <small className="text-muted">Queue: {data.runtimeHealth.queueDepth} / {data.runtimeHealth.queueCapacity}</small>
                </div>
                <div className="panel-body">
                  {data.messageRateSeries.length === 0 ? (
                    <div className="text-center text-muted py-5">
                      <i className="bi bi-broadcast fs-2 d-block mb-2 opacity-50" />
                      No real MQTT messages recorded in the last 24 hours.
                      <div className="small mt-1">No simulated or placeholder readings are shown.</div>
                    </div>
                  ) : (
                    <div style={{ height: 240 }}>
                      <Bar
                        data={chartData}
                        options={{
                          responsive: true,
                          maintainAspectRatio: false,
                          plugins: { legend: { display: false } },
                          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="col-lg-4">
              <div className="panel h-100">
                <div className="panel-header">
                  <span className="fw-semibold">Latest Alerts</span>
                  {hasPerm('reports.View') && (
                    <Link to="/reports" className="small text-decoration-none">View all</Link>
                  )}
                </div>
                <div className="panel-body p-0">
                  {data.latestAlerts.length === 0 ? (
                    <div className="p-4 text-center text-muted small">
                      No active alerts within your scope.
                    </div>
                  ) : (
                    <div className="list-group list-group-flush">
                      {data.latestAlerts.map((a) => (
                        <div key={a.id} className="list-group-item">
                          <div className="d-flex justify-content-between align-items-center mb-1">
                            <span className="fw-semibold small mono">{a.deviceCode}</span>
                            <StatusBadge state={a.severity} />
                          </div>
                          <div className="small text-muted">{a.message}</div>
                          <div className="text-muted" style={{ fontSize: '0.7rem' }}>{formatRelative(a.triggeredAtUtc)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <span className="fw-semibold">Assigned Devices</span>
              {hasPerm('devices.Create') && (
                <Link to="/devices" className="btn btn-sm btn-accent">
                  <i className="bi bi-plus-lg me-1" /> Manage Devices
                </Link>
              )}
            </div>
            <div className="table-responsive">
              <table className="table table-iot table-hover">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Type</th>
                    <th>Availability</th>
                    <th>Measured State</th>
                    <th>Fault</th>
                    <th>Last Live Seen</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentDevices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="text-center text-muted py-4">
                        No devices registered or assigned to your account yet.
                      </td>
                    </tr>
                  ) : (
                    data.recentDevices.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <div className="fw-semibold mono">{d.deviceCode}</div>
                          <div className="small text-muted">{d.name}</div>
                        </td>
                        <td>{d.deviceTypeName}</td>
                        <td>
                          <StatusBadge state={d.availabilityState} />
                          {d.lastMessageWasRetained && (
                            <span className="badge text-bg-light border ms-1" title="Last message was retained">Retained</span>
                          )}
                        </td>
                        <td>{d.operationalState ? <StatusBadge state={d.operationalState} /> : <span className="text-muted">—</span>}</td>
                        <td>{d.hasFault ? <StatusBadge state="Fault" label={d.faultCode ?? 'Fault'} /> : <span className="text-muted">None</span>}</td>
                        <td className="text-muted small">{formatRelative(d.lastSeenUtc)}</td>
                        <td className="text-end">
                          <Link to={`/devices/${d.id}`} className="btn btn-sm btn-outline-secondary">Details</Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
