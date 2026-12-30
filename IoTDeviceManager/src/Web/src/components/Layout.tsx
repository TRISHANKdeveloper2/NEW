import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

export const AppLayout: React.FC = () => {
  const { user, runtime, hasPerm, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const closeNav = () => setSidebarOpen(false);

  return (
    <div className="app-shell">
      <div className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`} onClick={closeNav} />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Main navigation">
        <div className="sidebar-brand">
          <div className="brand-mark">
            <i className="bi bi-cpu" />
          </div>
          <div>
            <div className="fw-semibold text-white" style={{ fontSize: '0.95rem', lineHeight: 1.2 }}>
              IoTDeviceManager
            </div>
            <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>Real MQTT Operations</div>
          </div>
        </div>

        <div className="sidebar-section-label">Operations</div>
        <NavLink to="/" end className="sidebar-link" onClick={closeNav}>
          <i className="bi bi-speedometer2" /> Dashboard
        </NavLink>
        {hasPerm('devices.View') && (
          <NavLink to="/devices" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-hdd-network" /> Devices
          </NavLink>
        )}
        {hasPerm('brokers.View') && (
          <NavLink to="/brokers" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-diagram-3" /> Broker Master
          </NavLink>
        )}
        {hasPerm('mqtt_console.View') && (
          <NavLink to="/console" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-terminal" /> MQTT Explorer
          </NavLink>
        )}
        {hasPerm('reports.View') && (
          <NavLink to="/reports" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-file-earmark-bar-graph" /> Reports &amp; Alerts
          </NavLink>
        )}
        {runtime?.simulatorsEnabled && hasPerm('simulators.View') && (
          <NavLink to="/simulators" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-sliders" /> Simulation Lab
          </NavLink>
        )}

        {(hasPerm('users.View') || hasPerm('roles.View') || hasPerm('sites.View') || hasPerm('audit.View') || hasPerm('settings.View')) && (
          <div className="sidebar-section-label">Administration</div>
        )}
        {hasPerm('users.View') && (
          <NavLink to="/admin/users" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-people" /> User Master
          </NavLink>
        )}
        {hasPerm('roles.View') && (
          <NavLink to="/admin/roles" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-shield-lock" /> Role Master
          </NavLink>
        )}
        {hasPerm('sites.View') && (
          <NavLink to="/admin/sites" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-geo-alt" /> Sites &amp; Types
          </NavLink>
        )}
        {hasPerm('audit.View') && (
          <NavLink to="/admin/audit" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-journal-text" /> Audit &amp; Diagnostics
          </NavLink>
        )}
        {hasPerm('settings.View') && (
          <NavLink to="/admin/settings" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-gear" /> System Settings
          </NavLink>
        )}

        <div className="sidebar-section-label">Support</div>
        <NavLink to="/help" className="sidebar-link" onClick={closeNav}>
          <i className="bi bi-question-circle" /> Help &amp; Guide
        </NavLink>

        <div className="mt-auto p-3 border-top border-secondary border-opacity-25">
          <NavLink to="/profile" className="sidebar-link px-2 py-2 rounded" onClick={closeNav}>
            <i className="bi bi-person-circle" />
            <span className="text-truncate">{user?.displayName ?? user?.username}</span>
          </NavLink>
          <button type="button" className="btn btn-sm btn-outline-light w-100 mt-2 opacity-75" onClick={handleLogout}>
            <i className="bi bi-box-arrow-right me-1" /> Sign out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-lg-none"
              aria-label="Toggle navigation"
              onClick={() => setSidebarOpen((v) => !v)}
            >
              <i className="bi bi-list fs-5" />
            </button>
            <div className="d-flex flex-wrap align-items-center gap-2">
              {runtime?.readOnly && (
                <span className="status-badge status-warning">Read-Only Mode</span>
              )}
              {!runtime?.ingestionEnabled && (
                <span className="status-badge status-unknown">Ingestion Paused</span>
              )}
              {runtime?.realCommandsEnabled ? (
                <span className="status-badge status-offline">Real Actuation Armed</span>
              ) : (
                <span className="status-badge status-online">Actuation Safe (Disabled)</span>
              )}
            </div>
          </div>

          <div className="d-flex align-items-center gap-2">
            {user?.roles.map((r) => (
              <span key={r.id} className="badge text-bg-light border d-none d-md-inline">
                {r.name}
              </span>
            ))}
          </div>
        </header>

        <main className="content-body">
          {user?.mustChangePassword && (
            <div className="alert alert-warning d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
              <span>
                <i className="bi bi-exclamation-triangle me-2" />
                You must change your password before continuing normal operations.
              </span>
              <NavLink to="/profile" className="btn btn-sm btn-warning">
                Change Password
              </NavLink>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
};
