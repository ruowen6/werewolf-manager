/**
 * Randomness is injected so the domain stays deterministic in tests. The
 * trusted runtime must supply a cryptographically secure implementation.
 */
export interface RandomSource {
  /** Returns an unbiased integer from 0 up to, but excluding, `maxExclusive`. */
  integer(maxExclusive: number): number;
}

export function buildDeck(
  roleCounts: Readonly<Record<string, number>>,
): string[] {
  return Object.entries(roleCounts).flatMap(([roleId, count]) =>
    Array.from({ length: count }, () => roleId),
  );
}

/** Fisher–Yates: every ordering is equally likely for an unbiased source. */
export function shuffle<T>(items: readonly T[], random: RandomSource): T[] {
  const shuffled = [...items];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = random.integer(index + 1);
    const current = shuffled[index] as T;
    shuffled[index] = shuffled[other] as T;
    shuffled[other] = current;
  }

  return shuffled;
}
