import React, { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { BrandLogo, TopProgressBar } from './UiPrimitives';
import { THEME_PRESETS } from '../theme';

export const AppLayout: React.FC = () => {
  const { user, runtime, preferences, hasPerm, updatePreferences, logout } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const closeNav = () => setSidebarOpen(false);

  const quickApplyTheme = async (themeId: string) => {
    const preset = THEME_PRESETS.find((t) => t.id === themeId);
    if (!preset) return;
    setThemeMenuOpen(false);
    try {
      await updatePreferences({
        themeId: preset.id,
        mode: preset.mode,
        accentColor: null,
        sidebarColor: null,
        surfaceColor: null,
        backgroundColor: null,
        borderRadius: preset.borderRadius,
        density: preferences.density,
      });
    } catch {
      // ignore transient error
    }
  };

  return (
    <div className="app-shell">
      <TopProgressBar />
      <div className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`} onClick={closeNav} />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Main navigation">
        <div className="sidebar-brand">
          <BrandLogo variant="sidebar" />
          <div className="d-flex align-items-center justify-content-between px-1">
            <span style={{ fontSize: '0.7rem', color: 'rgba(209, 222, 213, 0.72)', fontWeight: 500 }}>
              IIoT Device &amp; MQTT Console
            </span>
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

        {(hasPerm('users.View') || hasPerm('roles.View') || hasPerm('sites.View') || hasPerm('devices.View') || hasPerm('audit.View') || hasPerm('settings.View')) && (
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
            <i className="bi bi-geo-alt" /> Site Master
          </NavLink>
        )}
        {(hasPerm('devices.View') || hasPerm('sites.View')) && (
          <NavLink to="/admin/device-types" className="sidebar-link" onClick={closeNav}>
            <i className="bi bi-tags" /> Device Types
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

        <div className="sidebar-section-label">Preferences &amp; Help</div>
        <NavLink to="/appearance" className="sidebar-link" onClick={closeNav}>
          <i className="bi bi-palette" /> Appearance &amp; Themes
        </NavLink>
        <NavLink to="/help" className="sidebar-link" onClick={closeNav}>
          <i className="bi bi-question-circle" /> Help &amp; Guide
        </NavLink>

        <div className="mt-auto p-3 border-top border-secondary border-opacity-25">
          <NavLink to="/profile" className="sidebar-link px-2 py-2 mx-0" onClick={closeNav}>
            <span
              className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold flex-shrink-0"
              style={{ width: 28, height: 28, fontSize: '0.75rem', background: 'var(--iot-accent)', color: '#fff' }}
            >
              {(user?.displayName ?? user?.username ?? 'U')[0].toUpperCase()}
            </span>
            <div className="text-truncate" style={{ lineHeight: 1.2 }}>
              <div className="small fw-semibold text-truncate">{user?.displayName ?? user?.username}</div>
              <div style={{ fontSize: '0.68rem', opacity: 0.7 }} className="text-truncate">{user?.email}</div>
            </div>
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
                <span className="status-badge status-online">Actuation Safe</span>
              )}
            </div>
          </div>

          <div className="d-flex align-items-center gap-2 position-relative">
            {/* Quick Theme Switcher */}
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={() => setThemeMenuOpen((v) => !v)}
              aria-label="Switch theme"
              title="Switch Theme"
            >
              <i className="bi bi-palette" style={{ color: 'var(--iot-accent)' }} />
              <span className="d-none d-md-inline small">Theme</span>
            </button>

            {themeMenuOpen && (
              <>
                <div className="position-fixed inset-0" style={{ zIndex: 1050, inset: 0 }} onClick={() => setThemeMenuOpen(false)} />
                <div
                  className="panel position-absolute end-0 top-100 mt-2 p-2"
                  style={{ width: 260, zIndex: 1060, boxShadow: 'var(--iot-shadow-lg)' }}
                >
                  <div className="small fw-semibold px-2 py-1 text-muted">Quick Themes</div>
                  <div className="d-flex flex-column gap-1" style={{ maxHeight: 280, overflowY: 'auto' }}>
                    {THEME_PRESETS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`btn btn-sm text-start d-flex align-items-center justify-content-between ${preferences.themeId === t.id ? 'bg-light fw-semibold' : ''}`}
                        onClick={() => void quickApplyTheme(t.id)}
                      >
                        <span className="d-flex align-items-center gap-2">
                          <span
                            className="rounded-circle border"
                            style={{ width: 14, height: 14, background: t.accent, display: 'inline-block' }}
                          />
                          <span className="small">{t.name}</span>
                        </span>
                        <span className="badge text-bg-light border" style={{ fontSize: '0.62rem' }}>
                          {t.mode === 'dark' ? 'Dark' : 'Light'}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="border-top mt-2 pt-2">
                    <Link
                      to="/appearance"
                      className="btn btn-sm btn-accent w-100"
                      onClick={() => setThemeMenuOpen(false)}
                    >
                      Customize Theme &amp; Colors
                    </Link>
                  </div>
                </div>
              </>
            )}

            {user?.dataScope && (
              <span className="badge text-bg-light border d-none d-lg-inline small">
                Scope: {user.dataScope}
              </span>
            )}
            {user?.roles.map((r) => (
              <span key={r.id} className="badge text-bg-light border d-none d-md-inline">
                {r.name}
              </span>
            ))}
            <Link to="/profile" className="btn btn-sm btn-outline-secondary d-none d-sm-inline-flex align-items-center gap-1" title="My Profile">
              <i className="bi bi-person-circle" />
            </Link>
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
