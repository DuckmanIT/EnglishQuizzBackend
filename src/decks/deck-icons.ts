/** The emoji a deck can show. null on a deck means none was chosen: the frontend draws a book. */
export const DECK_ICONS = [
  '📚',
  '📖',
  '📝',
  '✏️',
  '📕',
  '⭐',
  '🎯',
  '💡',
  '🔥',
  '💎',
  '🎓',
  '🌟',
] as const;
export type DeckIcon = (typeof DECK_ICONS)[number];
