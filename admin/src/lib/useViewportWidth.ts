import { useEffect, useState } from 'react';

function readWidth(): number {
  if (typeof window === 'undefined') return 1280;
  return window.innerWidth;
}

/** Tracks the viewport width (rAF-throttled) so layouts can adapt to phone / tablet / desktop. */
export function useViewportWidth(): number {
  const [width, setWidth] = useState<number>(readWidth);

  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setWidth(readWidth()));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  return width;
}

/** True when the primary input can hover (mouse). Touch-only devices skip hover tooltips. */
export function canHover(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(hover: hover)').matches;
}
