import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentTheme =
  | 'claret'
  | 'ntu'
  | 'pine'
  | 'cobalt'
  | 'ochre'
  | 'slate'
  | 'sapphire'
  | 'neural'
  | 'emerald'
  | 'violet'
  | 'amber'
  | 'rose';

export interface AccentThemeOption {
  id: AccentTheme;
  name: string;
  primary: string;
  darkPrimary: string;
  royal: string;
  azure: string;
  darkAzure: string;
  colorSwatch: string;
}

export const ACCENT_THEMES: AccentThemeOption[] = [
  {
    id: 'claret',
    name: 'Đỏ Rượu Học Thuật',
    primary: '#8c1d35',
    darkPrimary: '#fb7185',
    royal: '#681326',
    azure: '#b42a48',
    darkAzure: '#fda4af',
    colorSwatch: '#8c1d35'
  },
  {
    id: 'ntu',
    name: 'Xanh Chàm Nguyễn Trãi',
    primary: '#1b3a6b',
    darkPrimary: '#7aa2f7',
    royal: '#12284d',
    azure: '#2f5899',
    darkAzure: '#93c5fd',
    colorSwatch: '#1b3a6b'
  },
  {
    id: 'pine',
    name: 'Xanh Thông Học Thuật',
    primary: '#195442',
    darkPrimary: '#4ade9d',
    royal: '#113a2e',
    azure: '#1f6f58',
    darkAzure: '#6ee7b7',
    colorSwatch: '#195442'
  },
  {
    id: 'cobalt',
    name: 'Xanh Lam Chuẩn',
    primary: '#1d4ed8',
    darkPrimary: '#60a5fa',
    royal: '#1e3a8a',
    azure: '#2563eb',
    darkAzure: '#93c5fd',
    colorSwatch: '#1d4ed8'
  },
  {
    id: 'ochre',
    name: 'Hổ Phách Lưu Trữ',
    primary: '#9a3412',
    darkPrimary: '#fbbf24',
    royal: '#92400e',
    azure: '#b45309',
    darkAzure: '#fcd34d',
    colorSwatch: '#9a3412'
  },
  {
    id: 'slate',
    name: 'Than Đá Tối Giản',
    primary: '#334155',
    darkPrimary: '#cbd5e1',
    royal: '#1e293b',
    azure: '#475569',
    darkAzure: '#cbd5e1',
    colorSwatch: '#334155'
  }
];

const LEGACY_ACCENT_MAP: Record<string, AccentTheme> = {
  sapphire: 'cobalt',
  neural: 'pine',
  emerald: 'pine',
  violet: 'claret',
  amber: 'ochre',
  rose: 'claret'
};

interface ThemeContextType {
  theme: ThemeMode;
  isDark: boolean;
  accentTheme: AccentTheme;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setAccentTheme: (accent: AccentTheme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const THEME_STORAGE_KEY = 'examguard_theme_mode';
const ACCENT_STORAGE_KEY = 'examguard_accent_theme';
const UI_WORLD_VERSION_KEY = 'examguard_ui_world_v2';

function ensureWorldV2Migration() {
  if (typeof window === 'undefined') return;
  try {
    if (!localStorage.getItem(UI_WORLD_VERSION_KEY)) {
      localStorage.setItem(THEME_STORAGE_KEY, 'light');
      localStorage.setItem(ACCENT_STORAGE_KEY, 'claret');
      localStorage.setItem(UI_WORLD_VERSION_KEY, 'academic-monograph');
    }
  } catch {
    // ignore storage errors
  }
}

function resolveInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  ensureWorldV2Migration();
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'system') {
    return saved;
  }
  return 'light';
}

function resolveInitialAccent(): AccentTheme {
  if (typeof window === 'undefined') return 'claret';
  ensureWorldV2Migration();
  const saved = localStorage.getItem(ACCENT_STORAGE_KEY) as AccentTheme | null;
  if (!saved) return 'claret';
  if (ACCENT_THEMES.some((t) => t.id === saved)) return saved;
  return LEGACY_ACCENT_MAP[saved] || 'claret';
}

function resolveDarkActive(mode: ThemeMode): boolean {
  if (mode === 'system') {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return mode === 'dark';
}

function applyThemeToDom(darkActive: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (darkActive) {
    root.classList.add('dark');
    root.classList.remove('light');
    root.setAttribute('data-theme', 'dark');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
    root.setAttribute('data-theme', 'light');
    root.style.colorScheme = 'light';
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(() => resolveInitialTheme());
  const [accentTheme, setAccentThemeState] = useState<AccentTheme>(() => resolveInitialAccent());

  const [isDark, setIsDark] = useState<boolean>(() => {
    const initial = resolveDarkActive(resolveInitialTheme());
    applyThemeToDom(initial);
    return initial;
  });

  useEffect(() => {
    const root = document.documentElement;
    const normalizedId = LEGACY_ACCENT_MAP[accentTheme] || accentTheme;
    const selected = ACCENT_THEMES.find((t) => t.id === normalizedId) || ACCENT_THEMES[0];
    const activePrimary = isDark ? selected.darkPrimary : selected.primary;
    const DARK_ROYAL_MAP: Record<string, string> = {
      claret: '#9f1239',
      ntu: '#1d4ed8',
      pine: '#195442',
      cobalt: '#1d4ed8',
      ochre: '#92400e',
      slate: '#334155',
    };
    const activeRoyal = isDark ? (DARK_ROYAL_MAP[selected.id] || selected.royal) : selected.royal;

    root.setAttribute('data-accent-theme', selected.id);
    root.style.setProperty('--color-electric', activePrimary);
    root.style.setProperty('--color-accent', activePrimary);
    root.style.setProperty('--color-royal', activeRoyal);
    root.style.setProperty('--color-azure', isDark ? selected.darkAzure : selected.azure);
    root.style.setProperty('--color-focus', isDark ? selected.darkPrimary : selected.primary);
    root.style.setProperty('--color-brand-primary', activePrimary);

    const parseChannel = (hexSlice: string, fallback: number) => {
      const parsed = parseInt(hexSlice, 16);
      return Number.isNaN(parsed) ? fallback : parsed;
    };

    const hexToRgb = (hex: string) => {
      const sanitized = hex.replace('#', '');
      const r = parseChannel(sanitized.substring(0, 2), 140);
      const g = parseChannel(sanitized.substring(2, 4), 29);
      const b = parseChannel(sanitized.substring(4, 6), 53);
      return `${r}, ${g}, ${b}`;
    };

    root.style.setProperty('--color-electric-rgb', hexToRgb(activePrimary));
    root.style.setProperty('--color-royal-rgb', hexToRgb(activeRoyal));
    root.style.setProperty('--color-azure-rgb', hexToRgb(selected.azure));
    localStorage.setItem(ACCENT_STORAGE_KEY, selected.id);
  }, [accentTheme, isDark]);

  useEffect(() => {
    const darkActive = resolveDarkActive(theme);
    setIsDark(darkActive);
    applyThemeToDom(darkActive);
    localStorage.setItem(THEME_STORAGE_KEY, theme);

    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = (e: MediaQueryListEvent) => {
        setIsDark(e.matches);
        applyThemeToDom(e.matches);
      };
      mediaQuery.addEventListener('change', listener);
      return () => mediaQuery.removeEventListener('change', listener);
    }
  }, [theme]);

  const setTheme = (newTheme: ThemeMode) => {
    setThemeState(newTheme);
  };

  const toggleTheme = () => {
    setThemeState(isDark ? 'light' : 'dark');
  };

  const setAccentTheme = (newAccent: AccentTheme) => {
    setAccentThemeState(LEGACY_ACCENT_MAP[newAccent] || newAccent);
  };

  return (
    <ThemeContext.Provider value={{ theme, isDark, accentTheme, setTheme, toggleTheme, setAccentTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme phải được sử dụng bên trong ThemeProvider');
  }
  return context;
};
