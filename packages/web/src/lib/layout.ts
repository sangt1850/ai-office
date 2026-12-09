import { useEffect, useState } from 'react';

/**
 * Screen size class for the app shell.
 *  - phone (< 720px): sidebar becomes a drawer, top bar + bottom nav appear
 *  - tablet (720–1099px): sidebar is forced into its icon rail
 *  - desktop (>= 1100px): sidebar follows the user's collapse toggle
 */
export type Layout = 'phone' | 'tablet' | 'desktop';

const PHONE = '(max-width: 719px)';
const TABLET = '(max-width: 1099px)';

function current(): Layout {
  if (typeof window === 'undefined' || !window.matchMedia) return 'desktop';
  if (window.matchMedia(PHONE).matches) return 'phone';
  if (window.matchMedia(TABLET).matches) return 'tablet';
  return 'desktop';
}

export function useLayout(): Layout {
  const [layout, setLayout] = useState<Layout>(current);
  useEffect(() => {
    const queries = [window.matchMedia(PHONE), window.matchMedia(TABLET)];
    const update = () => setLayout(current());
    for (const q of queries) q.addEventListener('change', update);
    update();
    return () => { for (const q of queries) q.removeEventListener('change', update); };
  }, []);
  return layout;
}
