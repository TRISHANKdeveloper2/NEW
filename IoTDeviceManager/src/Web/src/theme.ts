export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  mode: 'light' | 'dark';
  accent: string;
  accentDark: string;
  accentSoft: string;
  sidebarBg: string;
  sidebarHover: string;
  sidebarText: string;
  bg: string;
  surface: string;
  surfaceSubtle: string;
  border: string;
  text: string;
  textMuted: string;
  borderRadius: number;
}

export interface UserPreferences {
  themeId: string;
  mode: 'light' | 'dark';
  accentColor?: string | null;
  sidebarColor?: string | null;
  surfaceColor?: string | null;
  backgroundColor?: string | null;
  borderRadius: number;
  density: 'comfortable' | 'compact';
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  themeId: 'navionix',
  mode: 'light',
  accentColor: null,
  sidebarColor: null,
  surfaceColor: null,
  backgroundColor: null,
  borderRadius: 12,
  density: 'comfortable',
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'navionix',
    name: 'Navionix Brand',
    description: 'Official Navionix green & obsidian slate',
    mode: 'light',
    accent: '#2f7d12',
    accentDark: '#1c5a0d',
    accentSoft: '#e7f5e1',
    sidebarBg: '#0d1712',
    sidebarHover: '#16271e',
    sidebarText: '#d1ded5',
    bg: '#f3f7f2',
    surface: '#ffffff',
    surfaceSubtle: '#f7faf6',
    border: '#dce6da',
    text: '#0f1b13',
    textMuted: '#4b5f51',
    borderRadius: 12,
  },
  {
    id: 'navionix-dark',
    name: 'Navionix Night',
    description: 'Dark control room with signature Navionix green',
    mode: 'dark',
    accent: '#54b420',
    accentDark: '#3d9013',
    accentSoft: 'rgba(84, 180, 32, 0.18)',
    sidebarBg: '#09100c',
    sidebarHover: '#122018',
    sidebarText: '#c5d6cb',
    bg: '#0d1511',
    surface: '#131f19',
    surfaceSubtle: '#18271f',
    border: '#25392d',
    text: '#ecf3ee',
    textMuted: '#93aa9b',
    borderRadius: 12,
  },
  {
    id: 'indigo-saas',
    name: 'Indigo Enterprise',
    description: 'Modern executive SaaS indigo & crisp slate',
    mode: 'light',
    accent: '#4f46e5',
    accentDark: '#4338ca',
    accentSoft: '#eef2ff',
    sidebarBg: '#111827',
    sidebarHover: '#1f2937',
    sidebarText: '#cbd5e1',
    bg: '#f5f6fb',
    surface: '#ffffff',
    surfaceSubtle: '#f8fafc',
    border: '#e2e8f0',
    text: '#0f172a',
    textMuted: '#475569',
    borderRadius: 12,
  },
  {
    id: 'cobalt-scada',
    name: 'Cobalt SCADA',
    description: 'Industrial automation blue & steel',
    mode: 'light',
    accent: '#2563eb',
    accentDark: '#1d4ed8',
    accentSoft: '#dbeafe',
    sidebarBg: '#0b1220',
    sidebarHover: '#162036',
    sidebarText: '#cbd5e1',
    bg: '#f3f6fb',
    surface: '#ffffff',
    surfaceSubtle: '#f8fafc',
    border: '#dce4ef',
    text: '#0f172a',
    textMuted: '#475569',
    borderRadius: 10,
  },
  {
    id: 'ocean-teal',
    name: 'Ocean Telemetry',
    description: 'High-clarity aqua & cool slate',
    mode: 'light',
    accent: '#0d9488',
    accentDark: '#0f766e',
    accentSoft: '#ccfbf1',
    sidebarBg: '#0f172a',
    sidebarHover: '#1e293b',
    sidebarText: '#cbd5e1',
    bg: '#f2f7f7',
    surface: '#ffffff',
    surfaceSubtle: '#f7fbfb',
    border: '#d9e6e6',
    text: '#0f172a',
    textMuted: '#475569',
    borderRadius: 12,
  },
  {
    id: 'midnight-dark',
    name: 'Midnight Command',
    description: 'Dark SCADA cockpit with electric cyan',
    mode: 'dark',
    accent: '#38bdf8',
    accentDark: '#0ea5e9',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    sidebarBg: '#080c14',
    sidebarHover: '#11192a',
    sidebarText: '#c0cee3',
    bg: '#0c1220',
    surface: '#121b2e',
    surfaceSubtle: '#17223a',
    border: '#24324d',
    text: '#eef3fb',
    textMuted: '#94a7c4',
    borderRadius: 12,
  },
  {
    id: 'emerald-plant',
    name: 'Emerald Utility',
    description: 'Water & utility emerald palette',
    mode: 'light',
    accent: '#059669',
    accentDark: '#047857',
    accentSoft: '#d1fae5',
    sidebarBg: '#0d221c',
    sidebarHover: '#16352c',
    sidebarText: '#c7dfd7',
    bg: '#f2f8f5',
    surface: '#ffffff',
    surfaceSubtle: '#f6fbf8',
    border: '#d5e6de',
    text: '#0c1f19',
    textMuted: '#466157',
    borderRadius: 12,
  },
  {
    id: 'amber-forge',
    name: 'Industrial Amber',
    description: 'Warm manufacturing amber & charcoal',
    mode: 'light',
    accent: '#d97706',
    accentDark: '#b45309',
    accentSoft: '#fef3c7',
    sidebarBg: '#1c1917',
    sidebarHover: '#292524',
    sidebarText: '#d6d3d1',
    bg: '#f8f6f3',
    surface: '#ffffff',
    surfaceSubtle: '#faf9f7',
    border: '#e7e2da',
    text: '#1c1917',
    textMuted: '#57534e',
    borderRadius: 10,
  },
  {
    id: 'royal-violet',
    name: 'Royal Violet',
    description: 'Sleek violet analytics suite',
    mode: 'light',
    accent: '#7c3aed',
    accentDark: '#6d28d9',
    accentSoft: '#ede9fe',
    sidebarBg: '#18122b',
    sidebarHover: '#261d42',
    sidebarText: '#d5cfe8',
    bg: '#f6f4fa',
    surface: '#ffffff',
    surfaceSubtle: '#faf8fd',
    border: '#e4dff0',
    text: '#1e1633',
    textMuted: '#594e73',
    borderRadius: 14,
  },
  {
    id: 'crimson-ops',
    name: 'Crimson Control',
    description: 'High-contrast safety red & graphite',
    mode: 'light',
    accent: '#be123c',
    accentDark: '#9f1239',
    accentSoft: '#ffe4e6',
    sidebarBg: '#1a1114',
    sidebarHover: '#2c1c21',
    sidebarText: '#e3d1d6',
    bg: '#f8f4f5',
    surface: '#ffffff',
    surfaceSubtle: '#fbf8f9',
    border: '#eadde0',
    text: '#1f1216',
    textMuted: '#634c53',
    borderRadius: 10,
  },
];

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function darkenHex(hex: string, amount = 0.2): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const r = Math.max(0, Math.round(rgb.r * (1 - amount)));
  const g = Math.max(0, Math.round(rgb.g * (1 - amount)));
  const b = Math.max(0, Math.round(rgb.b * (1 - amount)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function lightenHex(hex: string, amount = 0.08): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const r = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * amount));
  const g = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * amount));
  const b = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * amount));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function softAccentFrom(hex: string, darkMode: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return darkMode ? 'rgba(47,125,18,0.18)' : '#e7f5e1';
  return darkMode
    ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.20)`
    : `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.12)`;
}

const STORAGE_KEY = 'navionix-iot-theme-cache';

export function getPreset(id?: string): ThemePreset {
  return THEME_PRESETS.find((t) => t.id === id) ?? THEME_PRESETS[0];
}

export function applyThemePreferences(prefs?: Partial<UserPreferences> | null) {
  const merged: UserPreferences = { ...DEFAULT_PREFERENCES, ...(prefs ?? {}) };
  const preset = getPreset(merged.themeId);
  const mode = merged.mode === 'dark' || merged.mode === 'light' ? merged.mode : preset.mode;
  const isDark = mode === 'dark';

  const accent = merged.accentColor || preset.accent;
  const sidebarBg = merged.sidebarColor || preset.sidebarBg;
  const bg = merged.backgroundColor || (isDark && preset.mode === 'light' ? '#0d1511' : !isDark && preset.mode === 'dark' ? '#f3f7f2' : preset.bg);
  const surface = merged.surfaceColor || (isDark && preset.mode === 'light' ? '#131f19' : !isDark && preset.mode === 'dark' ? '#ffffff' : preset.surface);
  const surfaceSubtle = isDark ? lightenHex(surface, 0.05) : preset.surfaceSubtle;
  const border = isDark ? lightenHex(surface, 0.13) : preset.border;
  const text = isDark ? '#eef3ef' : preset.text;
  const textMuted = isDark ? '#98afa1' : preset.textMuted;
  const radius = Math.max(4, Math.min(20, merged.borderRadius ?? preset.borderRadius));

  const root = document.documentElement;
  root.setAttribute('data-bs-theme', isDark ? 'dark' : 'light');
  root.setAttribute('data-density', merged.density === 'compact' ? 'compact' : 'comfortable');
  root.style.setProperty('--iot-accent', accent);
  root.style.setProperty('--iot-accent-dark', darkenHex(accent, 0.18));
  root.style.setProperty('--iot-accent-soft', softAccentFrom(accent, isDark));
  root.style.setProperty('--iot-sidebar-bg', sidebarBg);
  root.style.setProperty('--iot-sidebar-hover', lightenHex(sidebarBg, 0.08));
  root.style.setProperty('--iot-sidebar-text', preset.sidebarText);
  root.style.setProperty('--iot-bg', bg);
  root.style.setProperty('--iot-surface', surface);
  root.style.setProperty('--iot-surface-subtle', surfaceSubtle);
  root.style.setProperty('--iot-border', border);
  root.style.setProperty('--iot-border-strong', isDark ? lightenHex(surface, 0.2) : '#cbd5e1');
  root.style.setProperty('--iot-text', text);
  root.style.setProperty('--iot-text-muted', textMuted);
  root.style.setProperty('--iot-radius', `${radius}px`);

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
}

export function loadCachedPreferences(): UserPreferences | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<UserPreferences>) };
  } catch {
    return null;
  }
}
