import { randomInt } from 'node:crypto';

/** No I, L, O, 0 or 1: they are easy to mix up when read aloud or copied by hand. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 8;

/** About 8.5e11 possible codes, so guessing one or hitting a duplicate is not a concern. */
export function generateJoinCode(): string {
  return Array.from(
    { length: LENGTH },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');
}

/** The stored form of what the user typed ("abcd-2345" → "ABCD2345"), or null if it can't be a code. */
export function normalizeJoinCode(input: string): string | null {
  const code = input.replace(/[\s\p{Pd}]/gu, '').toUpperCase();
  return /^[A-Z0-9]{8}$/.test(code) ? code : null;
}
