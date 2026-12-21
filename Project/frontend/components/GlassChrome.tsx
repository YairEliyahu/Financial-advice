'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

const SPOTLIGHT = '.card, .panel, .tile, .metric-tile';
const PILL_HOSTS = '.seg, .segmented, .side-nav, .bottom-nav';

function placePills() {
  document.querySelectorAll<HTMLElement>(PILL_HOSTS).forEach((host) => {
    let pill = host.querySelector<HTMLElement>(':scope > .pill');
    if (!pill) {
      pill = document.createElement('span');
      pill.className = 'pill';
      pill.setAttribute('aria-hidden', 'true');
      host.prepend(pill);
    }
    const active = host.querySelector<HTMLElement>(
      ':scope > button.active, :scope > button[aria-pressed="true"], :scope > button[aria-selected="true"], :scope > a.active, :scope .side-link.active, :scope > .nav-more.active',
    );
    if (!active) {
      pill.style.width = '0px';
      pill.style.height = '0px';
      return;
    }
    const hostBox = host.getBoundingClientRect();
    const box = active.getBoundingClientRect();
    pill.style.width = `${box.width}px`;
    pill.style.height = `${box.height}px`;
    pill.style.transform = `translate(${box.left - hostBox.left}px, ${box.top - hostBox.top}px)`;
  });
}

export function GlassChrome() {
  const pathname = usePathname();

  useEffect(() => {
    function onMove(event: PointerEvent) {
      const node = event.target;
      if (!(node instanceof Element)) return;
      const card = node.closest(SPOTLIGHT);
      if (!(card instanceof HTMLElement)) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      card.style.setProperty('--my', `${event.clientY - rect.top}px`);
    }
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => document.removeEventListener('pointermove', onMove);
  }, []);

  useEffect(() => {
    placePills();
    const observer = new MutationObserver(() => placePills());
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'aria-pressed', 'aria-selected'] });
    window.addEventListener('resize', placePills);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', placePills);
    };
  }, [pathname]);

  return null;
}
