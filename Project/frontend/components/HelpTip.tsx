'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

type TipBox = { top: number; left: number; width: number; maxHeight: number };

function px(value: string): number {
  const probe = document.createElement('div');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.height = value;
  document.body.appendChild(probe);
  const height = probe.getBoundingClientRect().height;
  probe.remove();
  return height;
}

function placeTip(anchor: HTMLElement, pop: HTMLElement): TipBox {
  const gutter = 12;
  const safeLeft = px('env(safe-area-inset-left)');
  const safeRight = px('env(safe-area-inset-right)');
  const safeTop = px('env(safe-area-inset-top)');
  const safeBottom = px('env(safe-area-inset-bottom)');
  const marginLeft = gutter + safeLeft;
  const marginRight = gutter + safeRight;
  const marginTop = gutter + safeTop;
  const mobile = window.matchMedia('(max-width: 1023px)').matches;
  const marginBottom = gutter + safeBottom + (mobile ? px('var(--nav)') : 0);
  const rect = anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(288, Math.max(160, vw - marginLeft - marginRight));
  const spaceLeft = rect.left - marginLeft;
  const spaceRight = vw - marginRight - rect.right;
  let left = spaceLeft >= spaceRight ? rect.right - width : rect.left;
  left = Math.max(marginLeft, Math.min(left, vw - marginRight - width));

  pop.style.width = `${width}px`;
  const natural = pop.scrollHeight;
  const gap = 6;
  const below = vh - marginBottom - (rect.bottom + gap);
  const above = rect.top - gap - marginTop;
  const openBelow = below >= natural || below >= above;
  const maxHeight = Math.max(72, openBelow ? below : above);
  const height = Math.min(natural, maxHeight);
  const top = openBelow ? rect.bottom + gap : Math.max(marginTop, rect.top - gap - height);
  return { top, left, width, maxHeight };
}

export function HelpTip({ text, label = 'איך זה מחושב' }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<TipBox | null>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useIsoLayoutEffect(() => {
    if (!open) {
      setBox(null);
      return;
    }
    const anchor = rootRef.current?.querySelector('button');
    const pop = dialogRef.current;
    if (!anchor || !pop) return;

    function place() {
      const button = rootRef.current?.querySelector('button');
      const dialog = dialogRef.current;
      if (!button || !dialog) return;
      const next = placeTip(button, dialog);
      setBox((current) =>
        current &&
        current.top === next.top &&
        current.left === next.left &&
        current.width === next.width &&
        current.maxHeight === next.maxHeight
          ? current
          : next,
      );
    }

    place();
    let frame = 0;
    function onMove() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    }
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    window.visualViewport?.addEventListener('resize', onMove);
    window.visualViewport?.addEventListener('scroll', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
      window.visualViewport?.removeEventListener('resize', onMove);
      window.visualViewport?.removeEventListener('scroll', onMove);
    };
  }, [open, text]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus({ preventScroll: true });
    function onPointer(event: PointerEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || dialogRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span className="help-tip" ref={rootRef}>
      <button
        type="button"
        className="help-tip-button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M7.90039 8.07954C7.90039 3.30678 15.4004 3.30682 15.4004 8.07955C15.4004 11.4886 11.9913 10.8067 11.9913 14.8976" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 19.01L12.01 18.9989" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open
        ? createPortal(
            <div
              id={id}
              ref={dialogRef}
              role="dialog"
              tabIndex={-1}
              aria-label={label}
              className="help-tip-pop"
              style={
                box
                  ? { top: box.top, left: box.left, width: box.width, maxHeight: box.maxHeight }
                  : { visibility: 'hidden' }
              }
              onClick={(event) => event.stopPropagation()}
            >
              {text}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
