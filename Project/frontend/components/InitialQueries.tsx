'use client';

import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

export function InitialQueries({
  entries,
  children,
}: {
  entries: Array<{ key: QueryKey; data: unknown }>;
  children: ReactNode;
}) {
  const client = useQueryClient();
  useState(() => {
    for (const entry of entries) {
      if (entry.data) client.setQueryData(entry.key, entry.data);
    }
    return true;
  });
  return children;
}
