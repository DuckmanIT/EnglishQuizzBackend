import { createHash, randomBytes } from 'node:crypto';

/**
 * "On the right track" while typing, without sending the answer: each typed question carries a
 * random salt and the short hashes of every prefix of every accepted answer. The frontend hashes
 * what is typed the same way and looks it up, which tells it no more than a prefix check would.
 * The hashes are sorted, so their order does not give the letters away.
 */

/** Prefixes longer than this are not hashed: a longer text is on track while its first part is. */
export const PREFIX_CAP = 40;

/** Hex characters kept of each SHA-256: 32 bits, enough for a few hundred lookups. */
const HASH_LENGTH = 8;

/**
 * The text compared, here and in the frontend (keep the two the same): no tone marks (đ → d), lower
 * case, no punctuation, single spaces, no space at the start. A space at the end is kept: "take "
 * is on the way to "take over", "potential " is not on the way to "potential".
 */
export function prefixKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/^ /, '');
}

export const newPrefixSalt = () => randomBytes(8).toString('hex');

export function hashPrefix(salt: string, prefix: string): string {
  return createHash('sha256')
    .update(`${salt}:${prefix}`)
    .digest('hex')
    .slice(0, HASH_LENGTH);
}

/** The sorted hashes of every prefix (1 to PREFIX_CAP characters) of every accepted answer. */
export function prefixHashes(answers: string[], salt: string): string[] {
  const hashes = new Set<string>();
  for (const answer of answers) {
    const chars = [...prefixKey(answer).trimEnd()];
    for (
      let length = 1;
      length <= Math.min(chars.length, PREFIX_CAP);
      length++
    ) {
      hashes.add(hashPrefix(salt, chars.slice(0, length).join('')));
    }
  }
  return [...hashes].sort();
}
