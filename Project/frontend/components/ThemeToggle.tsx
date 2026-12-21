'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

export const THEME_STORAGE_KEY = 'shadow-ledger-theme';

type Theme = 'dark' | 'light';

const THEME_COLOR: Record<Theme, string> = {
  dark: '#0b1622',
  light: '#cfe5f8',
};

function readTheme(): Theme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function syncThemeColor(theme: Theme) {
  const color = THEME_COLOR[theme];
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', color);
    document.head.appendChild(meta);
    return;
  }
  metas.forEach((meta) => meta.setAttribute('content', color));
}

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
  syncThemeColor(theme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* private mode */
  }
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    const current = readTheme();
    setTheme(current);
    syncThemeColor(current);
  }, []);

  const next = theme === 'dark' ? 'light' : 'dark';
  const label = next === 'light' ? 'מצב בהיר' : 'מצב כהה';

  return (
    <button
      className={className ? `btn btn-ghost icon-btn theme-toggle ${className}` : 'btn btn-ghost icon-btn theme-toggle'}
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
    >
      <Sun className="theme-icon theme-icon-sun" aria-hidden="true" size={18} strokeWidth={1.75} />
      <Moon className="theme-icon theme-icon-moon" aria-hidden="true" size={18} strokeWidth={1.75} />
    </button>
  );
}
