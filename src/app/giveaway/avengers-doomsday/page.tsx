import { Suspense } from "react";
import { AvengersGiveawayScreen } from "@/components/giveaways/AvengersGiveawayScreen";

export default function AvengersGiveawayPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-4xl p-8 text-sm text-muted-foreground">Loading giveaway…</main>}>
      <AvengersGiveawayScreen />
    </Suspense>
  );
}
