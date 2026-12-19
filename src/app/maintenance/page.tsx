import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MaintenanceRetry } from '@/components/maintenance/MaintenanceRetry';
import { isMaintenanceActive } from '@/lib/maintenance/app-status';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'YRDLY will be back soon',
  description: 'YRDLY is down for scheduled maintenance and will be back shortly.',
  robots: { index: false, follow: false },
};

const reassurances = [
  'Your orders, tickets and bookings are safe',
  'Money held in escrow and your wallet balance are unchanged',
  'Your messages and listings will be right where you left them',
];

export default async function MaintenancePage() {
  // Someone who bookmarked or refreshed /maintenance after we reopened goes home.
  if (!(await isMaintenanceActive())) redirect('/');

  return (
    <main className="relative z-10 flex min-h-[100dvh] items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-3xl border border-border bg-card/95 p-8 text-center shadow-xl backdrop-blur sm:p-10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-512x512.png" alt="YRDLY" width={72} height={72} className="mx-auto mb-6 h-[72px] w-[72px] rounded-2xl" />
        <span className="mb-4 inline-flex items-center gap-2 rounded-full bg-[#82DB7E]/20 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-[#237A45]">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#237A45]" aria-hidden />
          Scheduled maintenance
        </span>
        <h1 className="mb-3 text-3xl font-bold tracking-tight text-foreground">We&rsquo;ll be back soon</h1>
        <p className="mb-6 text-base leading-relaxed text-muted-foreground">
          We&rsquo;re making some improvements to YRDLY. The app will be back shortly. Thanks for your patience.
        </p>
        <ul className="mb-8 space-y-2 text-left text-sm text-foreground">
          {reassurances.map((line) => (
            <li key={line} className="flex items-start gap-3 rounded-xl bg-muted/60 px-4 py-3">
              <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-[#237A45]" fill="currentColor" aria-hidden>
                <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.58l7.3-7.3a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
              </svg>
              <span>{line}</span>
            </li>
          ))}
        </ul>
        <MaintenanceRetry />
      </div>
    </main>
  );
}
