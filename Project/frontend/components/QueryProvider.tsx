'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { createAppQueryClient } from '../lib/queryClient';
import { queryKeys } from '../lib/queryKeys';
import type { SessionUser } from '../lib/types';

export function QueryProvider({ initialSession, children }: { initialSession: SessionUser | null; children: ReactNode }) {
  const [client] = useState(() => {
    const created = createAppQueryClient();
    if (initialSession) created.setQueryData(queryKeys.session(), initialSession);
    return created;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
