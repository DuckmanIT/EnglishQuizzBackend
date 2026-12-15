export interface ProgressCounts {
  cardCount: number;
  studiedCount: number;
  masteredCount: number;
  /** When the most recently started card was first studied. */
  lastFirstStudiedAt: Date | null;
}

/** Turns one person's card counts on an assignment into the progress shown to the class. */
export function toProgress(
  counts: ProgressCounts,
  dueAt: Date | null,
  now: Date,
) {
  const { cardCount, studiedCount, masteredCount } = counts;
  const isCompleted = cardCount > 0 && studiedCount >= cardCount;
  const completedAt = isCompleted ? counts.lastFirstStudiedAt : null;
  return {
    cardCount,
    studiedCount,
    masteredCount,
    progressPercent: cardCount
      ? Math.floor((studiedCount / cardCount) * 100)
      : 0,
    isCompleted,
    completedAt,
    isLate:
      dueAt !== null &&
      (isCompleted ? completedAt !== null && completedAt > dueAt : now > dueAt),
  };
}
