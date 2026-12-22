import type { SecureRandomSource } from '../../application/room-service';

const UINT32_RANGE = 2 ** 32;
const TOKEN_BYTES = 32;

/**
 * Web Crypto is available in Node, Deno and browsers. Rejection sampling keeps
 * integers unbiased, which a plain modulo would not.
 */
export const secureRandom: SecureRandomSource = {
  integer(maxExclusive) {
    if (
      !Number.isInteger(maxExclusive) ||
      maxExclusive < 1 ||
      maxExclusive > UINT32_RANGE
    ) {
      throw new RangeError('maxExclusive must be an integer from 1 to 2^32');
    }

    const limit = UINT32_RANGE - (UINT32_RANGE % maxExclusive);
    const buffer = new Uint32Array(1);
    let value: number;
    do {
      crypto.getRandomValues(buffer);
      value = buffer[0] as number;
    } while (value >= limit);
    return value % maxExclusive;
  },

  token() {
    const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
      '',
    );
  },
};
