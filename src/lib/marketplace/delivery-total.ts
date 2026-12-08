/** Buyer total in naira: item price plus an optional delivery fee, summed in kobo to avoid float drift. */
export function totalWithDelivery(priceNaira: number, deliveryFeeKobo = 0): number {
  const fee = Number.isSafeInteger(deliveryFeeKobo) && deliveryFeeKobo > 0 ? deliveryFeeKobo : 0;
  return (Math.round(priceNaira * 100) + fee) / 100;
}

export function formatKobo(kobo: number): string {
  return '₦' + (kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: kobo % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}
