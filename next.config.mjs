// next.config.mjs
import { fileURLToPath } from 'url';
import path from 'path';
import sentry from '@sentry/nextjs/config';
const { withSentryConfig } = sentry;

const posthogRegion = /^https:\/\/eu(?:\.i)?\.posthog\.com\/?$/.test(process.env.NEXT_PUBLIC_POSTHOG_HOST || '') ? 'eu' : 'us';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const supabaseStorageHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://yoiyqxtpmxnrrbqqidcs.supabase.co').hostname;

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_APP_RELEASE: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_APP_RELEASE || '' },
  // Share previews must receive complete metadata in the initial HTML, including
  // clients whose preview user agents are absent from Next's default bot list.
  htmlLimitedBots: /.*/,
  distDir: process.env.YRDLY_QA_BUILD === 'true' ? '.next-qa' : '.next',
  // Optimize images for mobile
  images: {
    // Keep production on direct Storage URLs until the incident root cause and
    // image-transformation quota are verified. Previews exercise the optimizer.
    unoptimized: process.env.VERCEL_ENV !== 'preview',
    formats: ['image/webp', 'image/avif'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    remotePatterns: [
      { protocol: 'https', hostname: 'yoiyqxtpmxnrrbqqidcs.supabase.co', pathname: '/storage/v1/**' },
      {
        protocol: 'https',
        hostname: supabaseStorageHost,
        pathname: '/storage/v1/**',
      },
      {
        protocol: 'https',
        hostname: 'api.yrdly.ng',
        pathname: '/storage/v1/**',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ]
  },
  
  // Pin Turbopack to the correct project root (avoids picking up C:\Users\JAY\package-lock.json)
  turbopack: {
    root: __dirname,
  },

  // Experimental features for better mobile performance
  experimental: {
    optimizePackageImports: ['@radix-ui/react-icons', 'lucide-react', '@radix-ui/react-accordion', '@radix-ui/react-alert-dialog', '@radix-ui/react-avatar', '@radix-ui/react-checkbox', '@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu', '@radix-ui/react-label', '@radix-ui/react-popover', '@radix-ui/react-progress', '@radix-ui/react-radio-group', '@radix-ui/react-scroll-area', '@radix-ui/react-select', '@radix-ui/react-separator', '@radix-ui/react-slider', '@radix-ui/react-slot', '@radix-ui/react-switch', '@radix-ui/react-tabs', '@radix-ui/react-toast', '@radix-ui/react-tooltip'],
  },
  
  // Turbopack configuration
  // Note: SVG handling in Turbopack is different from webpack
  // If you need SVG support, consider using next/image or a different approach
  
  // Compiler optimizations
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production' ? { exclude: ['error', 'warn'] } : false,
  },
  

  // Disable source maps in production for better performance
  productionBrowserSourceMaps: false,

  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: `https://${posthogRegion}-assets.i.posthog.com/static/:path*`,
      },
      {
        source: "/ingest/array/:path*",
        destination: `https://${posthogRegion}-assets.i.posthog.com/array/:path*`,
      },
      {
        source: "/ingest/:path*",
        destination: `https://${posthogRegion}.i.posthog.com/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/.well-known/apple-app-site-association",
        headers: [
          { key: "Content-Type", value: "application/json" }
        ]
      },
      {
        source: "/.well-known/assetlinks.json",
        headers: [
          { key: "Content-Type", value: "application/json" }
        ]
      }
    ];
  },
  
  skipTrailingSlashRedirect: true,
};

// The org/project defaults below are valid upload targets too.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN)
  && process.env.NEXT_PUBLIC_TELEMETRY_DISABLED !== 'true'
  && process.env.SENTRY_DISABLE_AUTO_UPLOAD !== 'true';

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG || 'yrdly-ltd',
  project: process.env.SENTRY_PROJECT || 'yrdly-app',
  authToken: process.env.SENTRY_AUTH_TOKEN,
  telemetry: false,
  silent: !process.env.CI,
  sourcemaps: { disable: !uploadSourceMaps, deleteSourcemapsAfterUpload: true },
  // Errors are captured by the SDK; no performance or navigation tracing is enabled.
  buildTimeInstrumentation: false,
});
