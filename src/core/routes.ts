export type AppRouteKey = 'home' | 'sandbox' | 'workbench' | 'privacy';

const WEB_ROUTES: Record<AppRouteKey, string> = {
  home: '/',
  sandbox: '/sandbox',
  workbench: '/workbench',
  privacy: '/privacy',
};

const EXT_ROUTES: Record<AppRouteKey, string> = {
  home: './index.html',
  sandbox: './demo.html',
  workbench: './dashboard.html',
  privacy: './privacy.html',
};

/**
 * Returns clean canonical paths on web origins (https://diffloop.vercel.app or localhost)
 * and relative HTML paths inside unpacked Chrome extensions (chrome-extension://) or file://.
 */
export function appRoute(route: AppRouteKey, hash = ''): string {
  const isWeb =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'https:' || window.location.protocol === 'http:');
  const base = isWeb ? WEB_ROUTES[route] : EXT_ROUTES[route];
  if (!hash) return base;
  return `${base}${hash.startsWith('#') ? hash : `#${hash}`}`;
}
