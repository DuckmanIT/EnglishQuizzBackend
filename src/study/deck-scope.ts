import type { Prisma } from '../generated/prisma/client.js';

/** Decks the caller may read (mirrors canRead in DecksService). */
export function readableDeck(userId: string): Prisma.DeckWhereInput {
  return {
    OR: [
      { ownerId: userId },
      { source: 'SYSTEM' },
      { visibility: { not: 'PRIVATE' } },
    ],
  };
}

/** The caller's own decks, plus readable decks where they have studied at least one card. */
export function studiedDeck(userId: string): Prisma.DeckWhereInput {
  return {
    AND: [
      readableDeck(userId),
      {
        OR: [
          { ownerId: userId },
          { cards: { some: { progress: { some: { userId } } } } },
        ],
      },
    ],
  };
}
