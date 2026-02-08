// ─── Global Credit ↔ USD Conversion ───
// 1 credit = $0.0001 USD. All services should use these helpers
// to convert between real-world USD pricing and in-game credits.

/**
 * USD value of a single credit.
 */
export const USD_PER_CREDIT = 0.0001;

/**
 * Number of credits equal to $1.00 USD.
 */
export const CREDITS_PER_USD = 1 / USD_PER_CREDIT; // 10,000

/**
 * Convert a USD amount to credits (rounded up).
 */
export function usdToCredits(usd: number): number {
  return Math.ceil(usd * CREDITS_PER_USD);
}

/**
 * Calculate the credit cost for a given number of tokens at a USD-per-million-tokens rate.
 * Returns 0 for zero tokens. Does NOT apply a floor — callers should apply their own minimum if needed.
 */
export function tokenCost(tokens: number, usdPerMillionTokens: number): number {
  if (tokens <= 0) return 0;
  const usd = (tokens / 1_000_000) * usdPerMillionTokens;
  return Math.ceil(usd * CREDITS_PER_USD);
}

/**
 * Estimate token count from a string (~4 characters per token).
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
