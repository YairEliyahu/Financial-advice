import type { Page } from '@playwright/test';

export interface LayoutIssue {
  kind: 'page-scroll' | 'overflow' | 'clipped-text' | 'overlap' | 'tap-target';
  selector: string;
  detail: string;
}

export async function collectLayoutIssues(page: Page, options: { tapTargets: boolean }): Promise<LayoutIssue[]> {
  return page.evaluate((tapTargets) => {
    const issues: LayoutIssue[] = [];

    function selector(el: Element): string {
      if (el.id) return `#${CSS.escape(el.id)}`;
      const parts: string[] = [];
      let node: Element | null = el;
      while (node && node !== document.body && parts.length < 5) {
        if (node.id) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        let part = node.tagName.toLowerCase();
        const classes = [...node.classList].filter((name) => !name.startsWith('rise')).slice(0, 2);
        if (classes.length > 0) part += `.${classes.join('.')}`;
        const parent = node.parentElement;
        if (parent) {
          const same = [...parent.children].filter((child) => child.tagName === node?.tagName);
          if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
        }
        parts.unshift(part);
        node = parent;
      }
      return parts.join(' > ') || el.tagName.toLowerCase();
    }

    function hidden(el: Element): boolean {
      if (!(el instanceof HTMLElement)) return true;
      if (el.classList.contains('sr-only')) return true;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return true;
      if (style.pointerEvents === 'none' && el.tagName !== 'A') return true;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 && rect.height < 2) return true;
      return false;
    }

    function inViewport(rect: DOMRect): boolean {
      return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    }

    function visibleInScrollParent(el: HTMLElement, rect: DOMRect): boolean {
      let node = el.parentElement;
      while (node && node !== document.body) {
        const style = getComputedStyle(node);
        const clips = ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY) || ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflow);
        if (clips) {
          const parent = node.getBoundingClientRect();
          const visibleY = Math.min(rect.bottom, parent.bottom) - Math.max(rect.top, parent.top);
          const visibleX = Math.min(rect.right, parent.right) - Math.max(rect.left, parent.left);
          if (visibleY < 8 || visibleX < 8) return false;
        }
        node = node.parentElement;
      }
      return true;
    }

    const scrolling = document.scrollingElement ?? document.documentElement;
    if (scrolling.scrollWidth > window.innerWidth + 1) {
      issues.push({
        kind: 'page-scroll',
        selector: 'html',
        detail: `scrollWidth ${scrolling.scrollWidth}px > viewport ${window.innerWidth}px`,
      });
    }

    const modal = document.querySelector('[role="dialog"][aria-modal="true"]');
    const elements = [...document.body.querySelectorAll('*')];
    for (const el of elements) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest('nextjs-portal')) continue;
      if (el.closest('.metric-strip')) continue;
      const forecastScroll = Boolean(el.closest('.forecast-card'));
      if (modal && !modal.contains(el)) continue;
      if (el.namespaceURI === 'http://www.w3.org/2000/svg' && el.tagName.toLowerCase() !== 'svg') continue;
      if (hidden(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      if (!forecastScroll && (rect.left < -1 || rect.right > window.innerWidth + 1)) {
        issues.push({
          kind: 'overflow',
          selector: selector(el),
          detail: `sticks out of the viewport (${Math.round(rect.left)}..${Math.round(rect.right)} vs 0..${window.innerWidth})`,
        });
      }

      const parent = el.parentElement;
      if (parent && parent !== document.body && parent !== document.documentElement) {
        const parentStyle = getComputedStyle(parent);
        const parentRect = parent.getBoundingClientRect();
        const sticksOut = rect.left < parentRect.left - 2 || rect.right > parentRect.right + 2;
        const scrolls = parentStyle.overflowX === 'auto' || parentStyle.overflowX === 'scroll';
        if (sticksOut && parentRect.width > 0 && !scrolls && parentStyle.position !== 'static') {
          issues.push({
            kind: 'overflow',
            selector: selector(el),
            detail: `overflows parent ${selector(parent)}`,
          });
        }
        if (scrolls && parent instanceof HTMLElement && parent.scrollWidth > parent.clientWidth + 2 && !parent.classList.contains('forecast-card') && !parent.classList.contains('forecast-scroll')) {
          issues.push({
            kind: 'overflow',
            selector: selector(parent),
            detail: `horizontal scroll inside parent (${parent.scrollWidth} > ${parent.clientWidth})`,
          });
        }
      }

      const textTags = new Set(['P', 'SPAN', 'A', 'BUTTON', 'H1', 'H2', 'H3', 'H4', 'LABEL', 'TD', 'TH', 'LI', 'STRONG', 'SMALL']);
      const hasDirectText = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0);
      if (textTags.has(el.tagName) && hasDirectText && el.scrollWidth > el.clientWidth + 2) {
        issues.push({
          kind: 'clipped-text',
          selector: selector(el),
          detail: `text scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`,
        });
      }
    }

    const interactive = [...document.querySelectorAll('button, a[href], input, select, textarea')].filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      if (hidden(el)) return false;
      if (modal && !modal.contains(el)) return false;
      if (el instanceof HTMLInputElement && el.type === 'file') return false;
      return inViewport(el.getBoundingClientRect());
    }) as HTMLElement[];

    for (let i = 0; i < interactive.length; i += 1) {
      const left = interactive[i]!;
      const a = left.getBoundingClientRect();
      if (!visibleInScrollParent(left, a)) continue;
      if (tapTargets && (a.width < 40 || a.height < 40)) {
        issues.push({
          kind: 'tap-target',
          selector: selector(left),
          detail: `${Math.round(a.width)}x${Math.round(a.height)}px`,
        });
      }
      for (let j = i + 1; j < interactive.length; j += 1) {
        const right = interactive[j]!;
        if (left.contains(right) || right.contains(left)) continue;
        const b = right.getBoundingClientRect();
        if (!visibleInScrollParent(right, b)) continue;
        const clip = (el: HTMLElement, rect: DOMRect) => {
          let left = rect.left;
          let rightEdge = rect.right;
          let top = rect.top;
          let bottom = rect.bottom;
          let node = el.parentElement;
          while (node && node !== document.body) {
            const style = getComputedStyle(node);
            const clips = ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY)
              || ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX)
              || ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflow);
            if (clips) {
              const parent = node.getBoundingClientRect();
              left = Math.max(left, parent.left);
              rightEdge = Math.min(rightEdge, parent.right);
              top = Math.max(top, parent.top);
              bottom = Math.min(bottom, parent.bottom);
            }
            node = node.parentElement;
          }
          return { left, right: rightEdge, top, bottom };
        };
        const clippedA = clip(left, a);
        const clippedB = clip(right, b);
        const overlapX = Math.min(clippedA.right, clippedB.right) - Math.max(clippedA.left, clippedB.left);
        const overlapY = Math.min(clippedA.bottom, clippedB.bottom) - Math.max(clippedA.top, clippedB.top);
        if (overlapX > 2 && overlapY > 2) {
          const fixedNav = left.closest('.bottom-nav') || right.closest('.bottom-nav');
          const scrolledToEnd = scrolling.scrollTop + window.innerHeight >= scrolling.scrollHeight - 2;
          if (fixedNav && !scrolledToEnd) continue;
          issues.push({
            kind: 'overlap',
            selector: `${selector(left)} ∩ ${selector(right)}`,
            detail: `${Math.round(overlapX)}x${Math.round(overlapY)}px overlap`,
          });
        }
      }
    }

    const seen = new Set<string>();
    return issues.filter((issue) => {
      const key = `${issue.kind}|${issue.selector}|${issue.detail}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, options.tapTargets);
}

export function formatLayoutIssues(issues: LayoutIssue[]): string {
  return issues.map((issue) => `${issue.kind}: ${issue.selector} — ${issue.detail}`).join('\n');
}

export function viewportFor(projectName: string): { width: number; height: number } {
  if (projectName === 'iphone') return { width: 390, height: 844 };
  if (projectName === 'laptop') return { width: 1280, height: 720 };
  return { width: 1440, height: 900 };
}
