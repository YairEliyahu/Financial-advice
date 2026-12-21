'use client';

import { Droplets, Square } from 'lucide-react';
import { useEffect, useState } from 'react';

export const GLASS_STORAGE_KEY = 'shadow-ledger-glass';

type GlassMode = 'liquid' | 'frosted';

function readGlass(): GlassMode {
  if (typeof document === 'undefined') return 'liquid';
  return document.documentElement.getAttribute('data-glass') === 'frosted' ? 'frosted' : 'liquid';
}

export function applyGlass(mode: GlassMode) {
  document.documentElement.setAttribute('data-glass', mode);
  document.documentElement.classList.toggle('liquid', mode === 'liquid');
  try {
    localStorage.setItem(GLASS_STORAGE_KEY, mode);
  } catch {
    /* private mode */
  }
}

export function GlassToggle({ className }: { className?: string }) {
  const [mode, setMode] = useState<GlassMode>('liquid');

  useEffect(() => {
    setMode(readGlass());
  }, []);

  const next = mode === 'liquid' ? 'frosted' : 'liquid';
  const label = 'שקיפות / זכוכית';
  const title = mode === 'liquid' ? 'זכוכית נוזלית' : 'זכוכית מוצקה';

  return (
    <button
      className={className ? `btn btn-ghost icon-btn glass-toggle ${className}` : 'btn btn-ghost icon-btn glass-toggle'}
      type="button"
      aria-label={label}
      title={`${label}: ${title}`}
      aria-pressed={mode === 'liquid'}
      onClick={() => {
        applyGlass(next);
        setMode(next);
      }}
    >
      {mode === 'liquid' ? (
        <Droplets aria-hidden="true" size={18} strokeWidth={1.75} />
      ) : (
        <Square aria-hidden="true" size={18} strokeWidth={1.75} />
      )}
    </button>
  );
}
