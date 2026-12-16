'use client';

import { useRef, useState } from 'react';

/** Synchronous lock so a second tap during the same gesture cannot start another request. */
export function useFormPending() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);

  async function run(work: () => Promise<void>): Promise<void> {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await work();
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return { pending, run };
}
