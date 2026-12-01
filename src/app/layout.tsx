import type { Metadata, Viewport } from 'next';

import './globals.css';
import { cn } from '@/lib/shared/utils';
import { Toaster } from '@/components/ui/toaster';
import { AuthProvider } from '@/hooks/use-supabase-auth';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { ThemeProvider } from "@/components/ThemeProvider";
import { AmbientBackground } from '@/components/ui/AmbientBackground';
import { ServiceWorkerRegister } from '@/components/providers/ServiceWorkerRegister';
import { PushNotificationManager } from '@/components/notifications/PushNotificationManager';
import { CrispChat } from '@/components/CrispChat';
import { TelemetryHandler } from '@/components/providers/TelemetryHandler';
import { AcquisitionCapture } from '@/components/providers/AcquisitionCapture';
import { GoogleMeasurement } from '@/components/providers/GoogleMeasurement';
import { googleTagManagerEnabled } from '@/lib/attribution/google-measurement';
import { PendingListingMeasurements } from '@/components/providers/PendingListingMeasurements';
import { SignupConversionHandler } from '@/components/providers/SignupConversionHandler';

export const metadata: Metadata = {
  metadataBase: new URL('https://app.yrdly.ng'),
  title: 'Yrdly - Your Neighborhood Network',
  description: 'Connect with your neighbors, share updates, and build a stronger community with Yrdly.',
  robots: { index: false, follow: false },
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Yrdly',
  },
  icons: {
    icon: '/icon-192x192.png',
    apple: '/icon-192x192.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#82DB7E',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head />

      <body suppressHydrationWarning className={cn('font-body antialiased min-h-[100dvh] bg-background')}>
        <AmbientBackground />
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          themes={['light', 'dark']}
          enableSystem={true}
          disableTransitionOnChange
          storageKey="yrdly-theme"
        >
          <AcquisitionCapture />
          <AuthProvider>
            <SignupConversionHandler />
            {googleTagManagerEnabled && <PendingListingMeasurements />}
            <TelemetryHandler />
            {children}
            <PushNotificationManager />
            <CrispChat />
          </AuthProvider>
          <Toaster />
          <Analytics />
          <SpeedInsights />
          <ServiceWorkerRegister />
          <GoogleMeasurement />

        </ThemeProvider>
      </body>
    </html>
  );
}
