"use client";

import { Suspense } from "react";
import { CommunityHub } from "@/components/communities/CommunityHub";
import { Skeleton } from "@/components/ui/skeleton";

export default function CommunityPage() {
  return (
    <Suspense fallback={<div className="space-y-4 p-4"><Skeleton className="h-10 w-48" /><Skeleton className="h-16 w-full rounded-2xl" /></div>}>
      <main className="mx-auto min-h-full w-full max-w-6xl px-4 pb-28 pt-5 sm:px-6 sm:pt-8">
        <CommunityHub />
      </main>
    </Suspense>
  );
}
