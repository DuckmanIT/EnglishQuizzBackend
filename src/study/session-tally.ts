import type { Prisma } from '../generated/prisma/client.js';
import { DEFAULT_LEVEL5_DAYS } from './srs.js';
import { tallySession, type SessionEvent, type SessionTally } from './coins.js';

type Db = Prisma.TransactionClient;

/** Every answer and MATCH timeout of a session, in the order they happened, tallied. */
export async function loadTally(
  db: Db,
  sessionId: string,
): Promise<SessionTally> {
  const [logs, misses] = await Promise.all([
    db.reviewLog.findMany({
      where: { sessionId },
      select: {
        id: true,
        cardId: true,
        mode: true,
        correct: true,
        answer: true,
        hintsUsed: true,
        reviewedAt: true,
      },
      orderBy: [{ reviewedAt: 'asc' }, { id: 'asc' }],
    }),
    db.studyMiss.findMany({
      where: { sessionId },
      select: { id: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const events: (SessionEvent & { at: Date })[] = [
    ...logs.map(({ reviewedAt, ...log }) => ({ ...log, at: reviewedAt })),
    ...misses.map(({ id, createdAt }) => ({
      id,
      cardId: null,
      mode: 'MATCH' as const,
      correct: false,
      answer: null,
      hintsUsed: null,
      at: createdAt,
    })),
  ];
  // Stable: an answer and a miss at the same millisecond keep the answer first.
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  return tallySession(events);
}

/** The user's level-5 review cycle in days. */
export async function level5Days(db: Db, userId: string): Promise<number> {
  const settings = await db.userSettings.findUnique({
    where: { userId },
    select: { srsLevel5Days: true },
  });
  return settings?.srsLevel5Days ?? DEFAULT_LEVEL5_DAYS;
}
