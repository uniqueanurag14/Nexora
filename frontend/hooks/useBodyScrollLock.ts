import React, { useEffect } from 'react';

let activeLockCount = 0;
let savedOverflow = '';
let savedPaddingRight = '';

export function lockBodyScroll(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (activeLockCount === 0) {
    savedOverflow = document.body.style.overflow;
    savedPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
  }
  activeLockCount += 1;
}

export function unlockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (activeLockCount <= 0) {
    activeLockCount = 0;
    return;
  }
  activeLockCount -= 1;
  if (activeLockCount === 0) {
    document.body.style.overflow = savedOverflow;
    document.body.style.paddingRight = savedPaddingRight;
  }
}

export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    lockBodyScroll();
    return () => {
      unlockBodyScroll();
    };
  }, [active]);
}

function isBlockingOverlay(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.dataset.scrollLockIgnore === 'true') return false;
  const cls = el.className;
  if (typeof cls !== 'string') return false;
  if (cls.includes('pointer-events-none') || cls.includes('hidden')) return false;
  if (el.getAttribute('aria-modal') === 'true') {
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }
  if (!cls.includes('fixed') || !cls.includes('inset-0')) return false;
  // Match modal/dialog overlays while skipping subtle background layers and sidebars
  const hasModalZ =
    /\bz-(?:40|50)\b/.test(cls) ||
    /\bz-\[(?:[5-9]\d|1\d\d)\]/.test(cls) ||
    el.getAttribute('role') === 'dialog';
  if (!hasModalZ) return false;
  // Skip mobile-only sidebar backdrop (md:hidden) on desktop viewports
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }
  return true;
}

/**
 * Watches the document for any mounted blocking modal overlay so even legacy
 * inline modals lock background page scrolling and restore it cleanly on close.
 */
export const GlobalModalScrollLock: React.FC = () => {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    let observerLocked = false;
    let rafId: number | null = null;

    const evaluate = () => {
      rafId = null;
      const candidates = document.querySelectorAll('.fixed.inset-0, [aria-modal="true"]');
      let hasOverlay = false;
      for (let i = 0; i < candidates.length; i += 1) {
        if (isBlockingOverlay(candidates[i])) {
          hasOverlay = true;
          break;
        }
      }
      if (hasOverlay && !observerLocked) {
        observerLocked = true;
        lockBodyScroll();
      } else if (!hasOverlay && observerLocked) {
        observerLocked = false;
        unlockBodyScroll();
      }
    };

    const schedule = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(evaluate);
      }
    };

    evaluate();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'aria-modal'],
    });
    window.addEventListener('resize', schedule);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (observerLocked) {
        observerLocked = false;
        unlockBodyScroll();
      }
    };
  }, []);

  return null;
};
