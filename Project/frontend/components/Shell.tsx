'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { labels } from '../../shared/labels';
import { api } from '../lib/api';
import { prefetchHref } from '../lib/prefetch';
import { queryKeys } from '../lib/queryKeys';
import type { SessionUser } from '../lib/types';
import { BrandMark } from './BrandMark';
import { FeedbackButton, FeedbackProvider } from './FeedbackWidget';
import { LoadingIndicator } from './LoadingIndicator';

const links = [
  { href: '/dashboard', label: labels.nav.dashboard },
  { href: '/today', label: labels.nav.today },
  { href: '/deals', label: labels.nav.deals },
  { href: '/clients', label: labels.nav.clients },
  { href: '/portfolio', label: labels.nav.portfolio },
  { href: '/expected', label: labels.nav.expected },
  { href: '/targets', label: labels.nav.targets },
  { href: '/forecast', label: labels.nav.forecast },
  { href: '/agreement', label: labels.nav.agreement },
  { href: '/settings', label: labels.nav.settings },
];

const moreHrefs = new Set(['/portfolio', '/expected', '/targets', '/forecast', '/agreement', '/settings']);

export function Shell({ children }: { children: (session: SessionUser) => ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const sessionQuery = useQuery({
    queryKey: queryKeys.session(),
    queryFn: () => api<SessionUser>('/api/auth/me'),
    retry: false,
  });
  const session = sessionQuery.data ?? null;
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const mainLinks = links.filter((link) => !moreHrefs.has(link.href));
  const moreLinks = links.filter((link) => moreHrefs.has(link.href));
  const moreActive = moreLinks.some((link) => pathname === link.href);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js');
    }
    if (sessionQuery.isError) router.replace('/');
  }, [router, sessionQuery.isError]);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    function close(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (moreRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('.nav-more')) return;
      setMoreOpen(false);
    }
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [moreOpen]);

  function logout() {
    void api('/api/auth/logout', { method: 'POST' }).finally(() => {
      queryClient.clear();
      router.replace('/');
    });
  }

  function warm(href: string) {
    prefetchHref(queryClient, href);
  }

  if (!session) {
    return (
      <main className="workspace-inner">
        <LoadingIndicator />
      </main>
    );
  }

  return (
    <FeedbackProvider>
    <div className="shell">
      <aside className="sidebar">
        <BrandMark phone={session.phone} />
        <nav className="side-nav" aria-label="ניווט ראשי">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={pathname === link.href ? 'side-link active' : 'side-link'}
              onMouseEnter={() => warm(link.href)}
              onFocus={() => warm(link.href)}
            >
              <NavIcon name={link.href} />
              {link.label}
            </Link>
          ))}
        </nav>
        <FeedbackButton className="feedback-fab-sidebar" />
        <button className="btn btn-ghost logout" type="button" onClick={logout}>
          יציאה
        </button>
      </aside>
      <div className="workspace">
        <div className="workspace-inner">
          <header className="mobile-top">
            <BrandMark />
            <div className="mobile-tools">
              <FeedbackButton />
              <button className="btn btn-ghost" type="button" onClick={logout}>
                יציאה
              </button>
            </div>
          </header>
          {children(session)}
        </div>
      </div>
      <nav className="bottom-nav" aria-label="ניווט">
        {mainLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className={pathname === link.href ? 'active' : undefined}
            onMouseEnter={() => warm(link.href)}
            onFocus={() => warm(link.href)}
          >
            <NavIcon name={link.href} />
            {link.label}
          </Link>
        ))}
        <button
          className={moreActive ? 'nav-more active' : 'nav-more'}
          type="button"
          aria-expanded={moreOpen}
          aria-controls="more-nav"
          onClick={() => setMoreOpen((open) => !open)}
        >
          <MoreIcon />
          עוד
        </button>
      </nav>
      {moreOpen ? (
        <div id="more-nav" className="more-sheet" ref={moreRef}>
          {moreLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={pathname === link.href ? 'active' : undefined}
              onMouseEnter={() => warm(link.href)}
              onFocus={() => warm(link.href)}
            >
              <NavIcon name={link.href} />
              {link.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
    </FeedbackProvider>
  );
}

function MoreIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="6" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="18" cy="12" r="1.7" />
    </svg>
  );
}

function NavIcon({ name }: { name: string }) {
  const common = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true as const };
  if (name === '/dashboard') {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="8" height="8" rx="2" />
        <rect x="13" y="3" width="8" height="5" rx="2" />
        <rect x="13" y="10" width="8" height="11" rx="2" />
        <rect x="3" y="13" width="8" height="8" rx="2" />
      </svg>
    );
  }
  if (name === '/today') {
    return (
      <svg {...common}>
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M8 3v4M16 3v4M4 10h16" />
        <path d="M8 14l2.2 2.2L16 11" />
      </svg>
    );
  }
  if (name === '/deals') {
    return (
      <svg {...common}>
        <path d="M6 4h12v16H6z" />
        <path d="M9 8h6M9 12h6M9 16h3" />
      </svg>
    );
  }
  if (name === '/forecast') {
    return (
      <svg {...common}>
        <path d="M4 19V5M4 19h16" />
        <path d="M7 15l4-5 3 3 5-7" />
      </svg>
    );
  }
  if (name === '/expected') {
    return (
      <svg {...common}>
        <path d="M5 7h14M5 12h14M5 17h9" />
        <path d="M16 15l2 2 4-4" />
      </svg>
    );
  }
  if (name === '/targets') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="7" />
        <circle cx="12" cy="12" r="3" />
        <path d="M12 5v2M12 17v2M5 12h2M17 12h2" />
      </svg>
    );
  }
  if (name === '/clients') {
    return (
      <svg {...common}>
        <circle cx="12" cy="8" r="3" />
        <path d="M5 19c1.5-3 3.8-4.5 7-4.5S17.5 16 19 19" />
      </svg>
    );
  }
  if (name === '/portfolio') {
    return (
      <svg {...common}>
        <path d="M12 3a9 9 0 1 0 9 9h-9z" />
        <path d="M13 3.1A9 9 0 0 1 20.9 11H13z" />
      </svg>
    );
  }
  if (name === '/settings') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M7 3h8l4 4v14H7z" />
      <path d="M15 3v5h5" />
    </svg>
  );
}
