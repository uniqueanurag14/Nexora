import { useCallback, useEffect, useState, RefObject } from 'react';

export interface PortalMenuStyle {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpward: boolean;
}

export function usePortalDropdownPosition(
  triggerRef: RefObject<HTMLElement | null>,
  isOpen: boolean,
  estimatedHeight = 280
): PortalMenuStyle | null {
  const [pos, setPos] = useState<PortalMenuStyle | null>(null);

  const update = useCallback(() => {
    if (typeof window === 'undefined' || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const gap = 6;
    const margin = 12;

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < Math.min(estimatedHeight, 220) && spaceAbove > spaceBelow;

    const width = Math.min(Math.max(rect.width, 200), viewportW - margin * 2);
    const left = Math.min(Math.max(rect.left, margin), viewportW - width - margin);
    const maxHeight = Math.max(160, Math.min(320, (openUpward ? spaceAbove : spaceBelow) - gap));

    setPos({
      top: openUpward ? undefined : rect.bottom + gap,
      bottom: openUpward ? viewportH - rect.top + gap : undefined,
      left,
      width,
      maxHeight,
      openUpward,
    });
  }, [triggerRef, estimatedHeight]);

  useEffect(() => {
    if (!isOpen) return;
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [isOpen, update]);

  return isOpen ? pos : null;
}
