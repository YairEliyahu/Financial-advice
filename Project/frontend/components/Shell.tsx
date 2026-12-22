'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarCheck,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  LineChart,
  ListChecks,
  LogOut,
  MoreHorizontal,
  PieChart,
  ScrollText,
  Search,
  Settings,
  Target,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { labels } from '../../shared/labels';
import { api } from '../lib/api';
import { prefetchHref } from '../lib/prefetch';
import { queryKeys } from '../lib/queryKeys';
import type { SessionUser } from '../lib/types';
import { BrandMark } from './BrandMark';
import { ReminderBell } from './ReminderBell';
import { CommandPalette } from './CommandPalette';
import { FeedbackButton, FeedbackProvider } from './FeedbackWidget';
import { GlassChrome } from './GlassChrome';
import { GlassToggle } from './GlassToggle';
import { LoadingIndicator } from './LoadingIndicator';
import { RouteTransition } from './RouteTransition';
import { ThemeToggle } from './ThemeToggle';

const links = [
  { href: '/dashboard', label: labels.nav.dashboard },
  { href: '/today', label: labels.nav.today },
  { href: '/deals', label: labels.nav.deals },
  { href: '/clients', label: labels.nav.clients },
  { href: '/import', label: labels.nav.importClients },
  { href: '/portfolio', label: labels.nav.portfolio },
  { href: '/expected', label: labels.nav.expected },
  { href: '/targets', label: labels.nav.targets },
  { href: '/forecast', label: labels.nav.forecast },
  { href: '/agreement', label: labels.nav.agreement },
  { href: '/settings', label: labels.nav.settings },
];

const groups = [
  { title: labels.shell.daily, hrefs: ['/dashboard', '/today', '/deals'] },
  { title: labels.shell.clients, hrefs: ['/clients', '/import', '/portfolio'] },
  { title: labels.shell.growth, hrefs: ['/expected', '/targets', '/forecast'] },
  { title: labels.shell.office, hrefs: ['/agreement', '/settings'] },
];

const moreHrefs = new Set(['/import', '/portfolio', '/expected', '/targets', '/forecast', '/agreement', '/settings']);

const icons = {
  '/dashboard': LayoutDashboard,
  '/today': CalendarCheck,
  '/deals': FileText,
  '/clients': Users,
  '/import': FileSpreadsheet,
  '/portfolio': PieChart,
  '/expected': ListChecks,
  '/targets': Target,
  '/forecast': LineChart,
  '/agreement': ScrollText,
  '/settings': Settings,
} as const;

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
  const [commandOpen, setCommandOpen] = useState(false);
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
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

  return (
    <FeedbackProvider>
      <GlassChrome />
      <div className="shell">
        <aside className="sidebar">
          <div className="sidebar-brand">
            <BrandMark phone={session?.phone} />
            <div className="sidebar-tools">
              <ReminderBell />
              <GlassToggle />
              <ThemeToggle />
            </div>
          </div>
          <button className="btn btn-ghost command-trigger" type="button" aria-label={labels.command.label} onClick={() => setCommandOpen(true)}>
            <Search aria-hidden="true" size={18} strokeWidth={1.75} />
            <span className="command-trigger-label">{labels.command.label}</span>
          </button>
          <nav className="side-nav" aria-label="ניווט ראשי">
            {groups.map((group) => (
              <div key={group.title} className="side-group">
                <p className="side-group-title">{group.title}</p>
                {links
                  .filter((link) => group.hrefs.includes(link.href))
                  .map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={pathname === link.href ? 'side-link active' : 'side-link'}
                      onPointerEnter={(event) => {
                        if (event.pointerType === 'mouse') warm(link.href);
                      }}
                      onFocus={() => warm(link.href)}
                    >
                      <NavIcon name={link.href} />
                      {link.label}
                    </Link>
                  ))}
              </div>
            ))}
          </nav>
          <FeedbackButton className="feedback-fab-sidebar" />
          <button className="btn btn-ghost logout" type="button" onClick={logout}>
            <LogOut aria-hidden="true" size={16} strokeWidth={1.75} />
            {labels.shell.logout}
          </button>
        </aside>
        <div className="workspace">
          <div className="workspace-inner">
            <header className="mobile-top">
              <BrandMark />
              <div className="mobile-tools">
                <ReminderBell />
                <GlassToggle />
                <ThemeToggle />
                <button className="btn btn-ghost command-trigger" type="button" aria-label={labels.command.label} onClick={() => setCommandOpen(true)}>
                  <Search aria-hidden="true" size={18} strokeWidth={1.75} />
                </button>
                <FeedbackButton />
                <button className="btn btn-ghost" type="button" onClick={logout}>
                  {labels.shell.logout}
                </button>
              </div>
            </header>
            {session ? <RouteTransition>{children(session)}</RouteTransition> : <LoadingIndicator />}
          </div>
        </div>
        <nav className="bottom-nav" aria-label="ניווט">
          {mainLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={pathname === link.href ? 'active' : undefined}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') warm(link.href);
              }}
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
            <MoreHorizontal aria-hidden="true" size={22} strokeWidth={1.75} />
            {labels.shell.more}
          </button>
        </nav>
        {moreOpen ? (
          <div id="more-nav" className="more-sheet" ref={moreRef}>
            {moreLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={pathname === link.href ? 'active' : undefined}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') warm(link.href);
                }}
                onFocus={() => warm(link.href)}
              >
                <NavIcon name={link.href} />
                {link.label}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    </FeedbackProvider>
  );
}

function NavIcon({ name }: { name: string }) {
  const Icon = icons[name as keyof typeof icons] ?? FileText;
  return <Icon aria-hidden="true" size={20} strokeWidth={1.75} />;
}
