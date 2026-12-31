import React, { useState } from 'react';
import { useAuth } from '../auth';
import { DEFAULT_PREFERENCES, getPreset, THEME_PRESETS, UserPreferences } from '../theme';
import { PageHeader } from '../components/UiPrimitives';
import { ApiError } from '../api';

export const AppearancePage: React.FC = () => {
  const { preferences, updatePreferences } = useAuth();
  const [draft, setDraft] = useState<UserPreferences>({ ...DEFAULT_PREFERENCES, ...preferences });
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const activePreset = getPreset(draft.themeId);

  const selectPreset = async (id: string) => {
    const preset = getPreset(id);
    const next: UserPreferences = {
      themeId: preset.id,
      mode: preset.mode,
      accentColor: null,
      sidebarColor: null,
      surfaceColor: null,
      backgroundColor: null,
      borderRadius: preset.borderRadius,
      density: draft.density,
    };
    setDraft(next);
    setBanner(null);
    setSaving(true);
    try {
      await updatePreferences(next);
      setBanner({ type: 'success', text: `Applied and saved "${preset.name}" to your account.` });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSaving(false);
    }
  };

  const saveCustom = async () => {
    setBanner(null);
    setSaving(true);
    try {
      await updatePreferences(draft);
      setBanner({ type: 'success', text: 'Custom theme saved to your account. It will load automatically whenever you sign in!' });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSaving(false);
    }
  };

  const resetBrand = async () => {
    setDraft({ ...DEFAULT_PREFERENCES });
    setSaving(true);
    setBanner(null);
    try {
      await updatePreferences({ ...DEFAULT_PREFERENCES });
      setBanner({ type: 'success', text: 'Reset to default Navionix Brand theme.' });
    } catch (ex) {
      setBanner({ type: 'danger', text: (ex as ApiError).detail });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Appearance & Theme Studio"
        subtitle="Pick from 10 curated enterprise themes or customize every color, radius, and spacing. Saved per-user in MongoDB across all devices."
        breadcrumbs={[{ label: 'Dashboard', to: '/' }, { label: 'Appearance & Themes' }]}
        actions={
          <>
            <button type="button" className="btn btn-sm btn-outline-secondary" disabled={saving} onClick={resetBrand}>
              Reset to Navionix Default
            </button>
            <button type="button" className="btn btn-sm btn-accent" disabled={saving} onClick={saveCustom}>
              {saving ? (
                <>
                  <span className="spinner-border spinner-border-sm me-1" role="status" /> Saving...
                </>
              ) : (
                <>
                  <i className="bi bi-check2-circle me-1" /> Save My Theme
                </>
              )}
            </button>
          </>
        }
      />

      {banner && <div className={`alert alert-${banner.type} small py-2`}>{banner.text}</div>}

      {/* 1. Curated Theme Presets */}
      <div className="panel mb-3">
        <div className="panel-header">
          <span className="fw-semibold">
            <i className="bi bi-stars me-1" style={{ color: 'var(--iot-accent)' }} />
            Enterprise Theme Gallery ({THEME_PRESETS.length} Themes)
          </span>
          <span className="small text-muted">Click any theme to preview &amp; save immediately</span>
        </div>
        <div className="panel-body">
          <div className="row g-3">
            {THEME_PRESETS.map((t) => {
              const isSelected = draft.themeId === t.id;
              return (
                <div key={t.id} className="col-6 col-md-4 col-xl-2">
                  <button
                    type="button"
                    className={`theme-swatch-card ${isSelected ? 'active' : ''}`}
                    onClick={() => void selectPreset(t.id)}
                  >
                    {/* Mini UI preview strip */}
                    <div
                      className="rounded-2 overflow-hidden border mb-2 d-flex"
                      style={{ height: 54, background: t.bg, borderColor: t.border }}
                    >
                      <div style={{ width: '28%', background: t.sidebarBg, padding: 5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span style={{ height: 5, borderRadius: 2, background: t.accent }} />
                        <span style={{ height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.28)' }} />
                        <span style={{ height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.18)' }} />
                      </div>
                      <div className="flex-grow-1 p-1 d-flex flex-column gap-1">
                        <div style={{ height: 9, borderRadius: 2, background: t.surface, border: `1px solid ${t.border}` }} />
                        <div className="d-flex gap-1 flex-grow-1">
                          <div style={{ flex: 1, borderRadius: 3, background: t.surface, border: `1px solid ${t.border}` }} />
                          <div style={{ flex: 1, borderRadius: 3, background: t.accentSoft }} />
                        </div>
                      </div>
                    </div>
                    <div className="d-flex justify-content-between align-items-center gap-1">
                      <span className="small fw-bold text-truncate">{t.name}</span>
                      {isSelected && <i className="bi bi-check-circle-fill" style={{ color: t.accent }} />}
                    </div>
                    <div className="text-muted text-truncate" style={{ fontSize: '0.68rem' }}>
                      {t.mode === 'dark' ? 'Dark' : 'Light'} · {t.accent}
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. Custom Theme Editor */}
      <div className="row g-3">
        <div className="col-lg-7">
          <div className="panel h-100">
            <div className="panel-header">
              <span className="fw-semibold">
                <i className="bi bi-sliders2 me-1" /> Custom Theme Editor
              </span>
              <span className="badge text-bg-light border small">Base: {activePreset.name}</span>
            </div>
            <div className="panel-body">
              <div className="row g-3">
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Display Mode</label>
                  <div className="btn-group btn-group-sm w-100">
                    <button
                      type="button"
                      className={`btn ${draft.mode === 'light' ? 'btn-accent' : 'btn-outline-secondary'}`}
                      onClick={() => setDraft((d) => ({ ...d, mode: 'light', surfaceColor: null, backgroundColor: null }))}
                    >
                      <i className="bi bi-sun me-1" /> Light Mode
                    </button>
                    <button
                      type="button"
                      className={`btn ${draft.mode === 'dark' ? 'btn-accent' : 'btn-outline-secondary'}`}
                      onClick={() => setDraft((d) => ({ ...d, mode: 'dark', surfaceColor: null, backgroundColor: null }))}
                    >
                      <i className="bi bi-moon-stars me-1" /> Dark Mode
                    </button>
                  </div>
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Table &amp; Card Density</label>
                  <div className="btn-group btn-group-sm w-100">
                    <button
                      type="button"
                      className={`btn ${draft.density === 'comfortable' ? 'btn-accent' : 'btn-outline-secondary'}`}
                      onClick={() => setDraft((d) => ({ ...d, density: 'comfortable' }))}
                    >
                      Comfortable
                    </button>
                    <button
                      type="button"
                      className={`btn ${draft.density === 'compact' ? 'btn-accent' : 'btn-outline-secondary'}`}
                      onClick={() => setDraft((d) => ({ ...d, density: 'compact' }))}
                    >
                      Compact
                    </button>
                  </div>
                </div>

                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Primary Accent Color</label>
                  <div className="input-group input-group-sm">
                    <input
                      type="color"
                      className="form-control form-control-color"
                      value={draft.accentColor || activePreset.accent}
                      onChange={(e) => setDraft((d) => ({ ...d, accentColor: e.target.value }))}
                    />
                    <input
                      className="form-control mono"
                      value={draft.accentColor || activePreset.accent}
                      onChange={(e) => setDraft((d) => ({ ...d, accentColor: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Sidebar Color</label>
                  <div className="input-group input-group-sm">
                    <input
                      type="color"
                      className="form-control form-control-color"
                      value={draft.sidebarColor || activePreset.sidebarBg}
                      onChange={(e) => setDraft((d) => ({ ...d, sidebarColor: e.target.value }))}
                    />
                    <input
                      className="form-control mono"
                      value={draft.sidebarColor || activePreset.sidebarBg}
                      onChange={(e) => setDraft((d) => ({ ...d, sidebarColor: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Card Surface Color</label>
                  <div className="input-group input-group-sm">
                    <input
                      type="color"
                      className="form-control form-control-color"
                      value={draft.surfaceColor || activePreset.surface}
                      onChange={(e) => setDraft((d) => ({ ...d, surfaceColor: e.target.value }))}
                    />
                    <input
                      className="form-control mono"
                      value={draft.surfaceColor || activePreset.surface}
                      onChange={(e) => setDraft((d) => ({ ...d, surfaceColor: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="col-md-6">
                  <label className="form-label small fw-semibold">Canvas Background</label>
                  <div className="input-group input-group-sm">
                    <input
                      type="color"
                      className="form-control form-control-color"
                      value={draft.backgroundColor || activePreset.bg}
                      onChange={(e) => setDraft((d) => ({ ...d, backgroundColor: e.target.value }))}
                    />
                    <input
                      className="form-control mono"
                      value={draft.backgroundColor || activePreset.bg}
                      onChange={(e) => setDraft((d) => ({ ...d, backgroundColor: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="col-12">
                  <label className="form-label small fw-semibold d-flex justify-content-between">
                    <span>Corner Radius</span>
                    <span className="mono">{draft.borderRadius}px</span>
                  </label>
                  <input
                    type="range"
                    className="form-range"
                    min={4}
                    max={20}
                    step={1}
                    value={draft.borderRadius}
                    onChange={(e) => setDraft((d) => ({ ...d, borderRadius: Number(e.target.value) }))}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Live Preview */}
        <div className="col-lg-5">
          <div className="panel h-100">
            <div className="panel-header"><span className="fw-semibold">Live Preview</span></div>
            <div className="panel-body">
              <div
                className="border overflow-hidden d-flex"
                style={{
                  borderRadius: draft.borderRadius,
                  background: draft.backgroundColor || (draft.mode === 'dark' ? '#0d1511' : activePreset.bg),
                  minHeight: 220,
                }}
              >
                <div
                  className="p-2 d-flex flex-column gap-2"
                  style={{ width: 92, background: draft.sidebarColor || activePreset.sidebarBg }}
                >
                  <div className="bg-white rounded-2 p-1 text-center">
                    <img src="/brand/navionix-mark.png" alt="N" style={{ height: 22, width: 'auto' }} />
                  </div>
                  <div className="rounded-2 px-2 py-1 text-white" style={{ fontSize: 10, background: draft.accentColor || activePreset.accent }}>Dashboard</div>
                  <div className="px-2 py-1 text-white opacity-75" style={{ fontSize: 10 }}>Devices</div>
                  <div className="px-2 py-1 text-white opacity-75" style={{ fontSize: 10 }}>Brokers</div>
                </div>
                <div className="flex-grow-1 p-3 d-flex flex-column gap-2">
                  <div
                    className="p-2 border"
                    style={{
                      borderRadius: Math.max(4, draft.borderRadius - 2),
                      background: draft.surfaceColor || (draft.mode === 'dark' ? '#131f19' : activePreset.surface),
                      color: draft.mode === 'dark' ? '#eef3ef' : '#0f1b13',
                    }}
                  >
                    <div className="d-flex justify-content-between align-items-center">
                      <strong className="small">Active Pumps</strong>
                      <span className="badge" style={{ background: draft.accentColor || activePreset.accent, color: '#fff' }}>Online</span>
                    </div>
                    <div className="fs-4 fw-bold mt-1">12 / 14</div>
                  </div>
                  <div className="d-flex gap-2 mt-auto">
                    <span className="btn btn-sm text-white" style={{ background: draft.accentColor || activePreset.accent, borderRadius: Math.max(4, draft.borderRadius - 4) }}>
                      Primary Action
                    </span>
                    <span className="btn btn-sm btn-outline-secondary" style={{ borderRadius: Math.max(4, draft.borderRadius - 4) }}>
                      Secondary
                    </span>
                  </div>
                </div>
              </div>
              <div className="small text-muted mt-3">
                <i className="bi bi-cloud-check me-1" />
                Click <strong>Save My Theme</strong> above to persist this exact look to your user profile in MongoDB.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
