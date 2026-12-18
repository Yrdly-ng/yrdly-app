"use client";

import { useEffect, useState } from "react";

/** Money features this deployment can complete, from /api/config/features. */
export type Features = {
  paidTickets: boolean;
  eventWithdrawals: boolean;
  bookingPayments: boolean;
  delivery: boolean;
  deliveryPayment: boolean;
};

/** Null until loaded, or when the request fails: callers keep their existing behaviour then. */
export function useFeatures(): Features | null {
  const [features, setFeatures] = useState<Features | null>(null);
  useEffect(() => {
    let active = true;
    fetch("/api/config/features")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (active && data && typeof data === "object") setFeatures(data as Features); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return features;
}
