// Money is cents everywhere, fractions of a cent kept until it is shown.

const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const small = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4, maximumFractionDigits: 12 });
// Cut, not rounded: never more coins than there are.
const count = [0, 2, 4].map((digits) => new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, roundingMode: "trunc" }));
const tiny = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3, maximumFractionDigits: 12 });

/** 101500 -> "1,015.00 €", with a true minus and a space that never breaks. */
export function eur(cents: number): string {
  const whole = Math.round(Math.abs(cents));
  return `${cents < 0 && whole ? "−" : ""}${two.format(whole / 100)} €`;
}

/** What one coin costs: "164.00 €", or "0.1842 €" for a small one. */
export function price(cents: number): string {
  return Math.abs(cents) >= 100 || cents === 0 ? eur(cents) : `${small.format(cents / 100)} €`;
}

/** How many coins: "9,962", "12.5", or "0.0000123" for next to none. */
export function amount(units: number): string {
  const size = Math.abs(units);
  if (size !== 0 && size < 0.001) return tiny.format(units);
  // A hair under a round number is float dust.
  return count[size >= 1000 ? 0 : size >= 10 ? 1 : 2].format(Number(units.toFixed(9)));
}

export const percent = (share: number) => `${share < 0 ? "−" : "+"}${Math.abs(share).toFixed(1)}%`;

/** A moment, or an ISO day, as the day it is in Germany. */
export function day(at: Date | string, year = true): string {
  if (at === "") return "an unknown day";
  return new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: year ? "numeric" : undefined,
    timeZone: "Europe/Berlin",
  });
}

export const short = (address: string) => (address.length > 14 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address);
