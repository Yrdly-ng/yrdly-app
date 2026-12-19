import { productionAppHost } from './lib/auth/auth-navigation';
import { isMaintenanceActive } from './lib/maintenance/app-status';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Geo-restriction: Restrict account creation to Nigeria ('NG')
  const isSignupPath = pathname === '/signup' || pathname.startsWith('/onboarding') || pathname.startsWith('/api/auth/signup');
  if (isSignupPath) {
    const country = request.headers.get('x-vercel-ip-country') || request.headers.get('cf-ipcountry');
    if (country && country.toUpperCase() !== 'NG') {
      return NextResponse.json(
        { error: 'Account creation is currently only available to users located in Nigeria.' },
        { status: 403 }
      );
    }
  }

  // Nextdoor-style handoff: redirect the app's /login page back to the marketing site.
  // Off unless AUTH_MARKETING_HANDOFF=true: the marketing form always lands on /home,
  // so turning it on loses the deep link in `next` (a shared listing, event or chat).
  const handoffEnabled = process.env.AUTH_MARKETING_HANDOFF === 'true';
  if (handoffEnabled && request.nextUrl.hostname.toLowerCase() === productionAppHost() && (pathname === '/login' || pathname === '/signup')) {
    const marketingUrl = process.env.NEXT_PUBLIC_MARKETING_URL || 'https://yrdly.ng';
    const redirectUrl = new URL(marketingUrl);
    request.nextUrl.searchParams.forEach((value, key) => redirectUrl.searchParams.set(key, value));

    // Logged-out visitors to /home are redirected here with the original URL
    // inside "next". Copy ONLY bounded public campaign tags onto the marketing
    // landing URL so the source survives the app -> marketing-site handoff.
    const next = request.nextUrl.searchParams.get('next');
    if (next?.startsWith('/') && !next.startsWith('//')) {
      try {
        const nested = new URL(next, request.nextUrl.origin);
        for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
          const value = nested.searchParams.get(key);
          if (value && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value) &&
              !redirectUrl.searchParams.has(key)) {
            redirectUrl.searchParams.set(key, value);
          }
        }
      } catch { /* Malformed next is never allowed to break login. */ }
    }
    return NextResponse.redirect(redirectUrl);
  }

  // Maintenance: one switch in the database (or MAINTENANCE_MODE=true) shows every
  // page the maintenance screen. API routes are left alone so payment webhooks and
  // cron get a JSON error they can retry, and files (icons, manifest, the
  // .well-known app-link files) keep loading.
  const isAllowedPath =
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/static') ||
    pathname.startsWith('/images') ||
    pathname.startsWith('/monitoring') ||
    pathname.startsWith('/.well-known') ||
    pathname.startsWith('/maintenance') ||
    /\.[a-z0-9]+$/i.test(pathname);

  if (isAllowedPath || !(await isMaintenanceActive())) {
    return NextResponse.next();
  }

  // Rewrite rather than redirect: the address stays the same, so the page's
  // auto-refresh brings people straight back to where they were.
  const url = request.nextUrl.clone();
  url.pathname = '/maintenance';
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ['/((?!_next|static|images|favicon\.ico|robots\.txt|sitemap\.xml|monitoring|maintenance).*)'],
};

