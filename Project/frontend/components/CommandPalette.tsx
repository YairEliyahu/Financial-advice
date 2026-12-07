'use client';

import { Command } from 'cmdk';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LayoutDashboard, Search } from 'lucide-react';
import { labels } from '../../shared/labels';
import { fetchClientPage } from '../lib/endpoints';

const screens = [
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

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const text = labels.command;
  const clients = useQuery({
    queryKey: ['command-clients', query.trim()],
    queryFn: () => fetchClientPage({ q: query.trim(), page: 1, pageSize: 8 }),
    enabled: open && query.trim().length > 0,
  });

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  function go(href: string) {
    onOpenChange(false);
    router.push(href);
  }

  if (!open) return null;

  return (
    <Command.Dialog
      open
      onOpenChange={onOpenChange}
      label={text.label}
      vimBindings={false}
      contentClassName="command-dialog"
      overlayClassName="command-overlay"
    >
      <div className="command-input-row">
        <Search aria-hidden="true" size={18} strokeWidth={1.75} />
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder={text.placeholder}
        />
      </div>
      <Command.List>
        <Command.Empty>{text.empty}</Command.Empty>
        <Command.Group heading={text.screens}>
          {screens.map((screen) => (
            <Command.Item key={screen.href} value={screen.label} onSelect={() => go(screen.href)}>
              <LayoutDashboard aria-hidden="true" size={16} strokeWidth={1.75} />
              {screen.label}
            </Command.Item>
          ))}
        </Command.Group>
        {query.trim() && clients.data?.clients.length ? (
          <Command.Group heading={text.clients}>
            {clients.data.clients.map((client) => (
              <Command.Item key={client.id} value={`${client.fullName} ${client.id}`} onSelect={() => go(`/clients?client=${client.id}`)}>
                {client.fullName}
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}
      </Command.List>
    </Command.Dialog>
  );
}
