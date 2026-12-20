-- SRS levels 0–5 replace FSRS for scheduling (src/study/srs.ts). Additive only: the FSRS columns stay,
-- unused. Every statement is safe to run again: the backfill only touches rows it has not filled yet.

-- CardProgress: level, next review, and when the level last changed.
ALTER TABLE "CardProgress" ADD COLUMN IF NOT EXISTS "srsLevel" INTEGER;
ALTER TABLE "CardProgress" ADD COLUMN IF NOT EXISTS "nextReviewAt" TIMESTAMP(3);
ALTER TABLE "CardProgress" ADD COLUMN IF NOT EXISTS "srsLevelAt" TIMESTAMP(3);

-- Not studied yet or still (re)learning: level 0. Otherwise by the current review interval:
-- ≤ 1 day → 1, ≤ 3 → 2, ≤ 7 → 3, ≤ 14 → 4, more → 5. The due date is kept, except at level 5, which
-- follows the default level-5 cycle of 0 days ("learned", no review).
UPDATE "CardProgress" SET
  "srsLevel" = CASE
    WHEN "state" <> 'REVIEW' THEN 0
    WHEN "scheduledDays" <= 1 THEN 1
    WHEN "scheduledDays" <= 3 THEN 2
    WHEN "scheduledDays" <= 7 THEN 3
    WHEN "scheduledDays" <= 14 THEN 4
    ELSE 5
  END,
  "nextReviewAt" = CASE
    WHEN "state" = 'REVIEW' AND "scheduledDays" > 14 THEN NULL
    ELSE "due"
  END,
  "srsLevelAt" = COALESCE("srsLevelAt", "lastReview", CURRENT_TIMESTAMP)
WHERE "srsLevel" IS NULL;

ALTER TABLE "CardProgress" ALTER COLUMN "srsLevel" SET DEFAULT 0;
ALTER TABLE "CardProgress" ALTER COLUMN "srsLevel" SET NOT NULL;
ALTER TABLE "CardProgress" ALTER COLUMN "srsLevelAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "CardProgress" ALTER COLUMN "srsLevelAt" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "CardProgress_userId_nextReviewAt_idx" ON "CardProgress"("userId", "nextReviewAt");

-- "Learned" flag, independent of the SRS level.
CREATE TABLE IF NOT EXISTS "LearnedCard" (
    "userId" UUID NOT NULL,
    "cardId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LearnedCard_pkey" PRIMARY KEY ("userId","cardId")
);
CREATE INDEX IF NOT EXISTS "LearnedCard_cardId_idx" ON "LearnedCard"("cardId");
DO $$ BEGIN
  ALTER TABLE "LearnedCard" ADD CONSTRAINT "LearnedCard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "LearnedCard" ADD CONSTRAINT "LearnedCard_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Level-5 review cycle in days (0 = never).
ALTER TABLE "UserSettings" ADD COLUMN IF NOT EXISTS "srsLevel5Days" INTEGER NOT NULL DEFAULT 0;

-- Sessions: SRS reviews, coins before the daily limit.
ALTER TABLE "StudySession" ADD COLUMN IF NOT EXISTS "isSrs" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudySession" ADD COLUMN IF NOT EXISTS "coinsExpected" INTEGER;

-- Answers: hints taken, and the SRS level before an answer that moved it.
ALTER TABLE "ReviewLog" ADD COLUMN IF NOT EXISTS "hintsUsed" INTEGER;
ALTER TABLE "ReviewLog" ADD COLUMN IF NOT EXISTS "srsLevelBefore" INTEGER;

-- Hints: the letters already revealed.
ALTER TABLE "StudyHint" ADD COLUMN IF NOT EXISTS "positions" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- MATCH timeouts: a wrong move tied to no card.
CREATE TABLE IF NOT EXISTS "StudyMiss" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudyMiss_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StudyMiss_sessionId_idx" ON "StudyMiss"("sessionId");
DO $$ BEGIN
  ALTER TABLE "StudyMiss" ADD CONSTRAINT "StudyMiss_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StudySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
