-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SessionMode" ADD VALUE 'RHYTHM_TYPE';
ALTER TYPE "SessionMode" ADD VALUE 'QUICK_CHOICE';
ALTER TYPE "SessionMode" ADD VALUE 'WORD_BUILD';
ALTER TYPE "SessionMode" ADD VALUE 'TRANSLATE';
ALTER TYPE "SessionMode" ADD VALUE 'PRONUNCIATION';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StudyMode" ADD VALUE 'RHYTHM_TYPE';
ALTER TYPE "StudyMode" ADD VALUE 'QUICK_CHOICE';
ALTER TYPE "StudyMode" ADD VALUE 'WORD_BUILD';
ALTER TYPE "StudyMode" ADD VALUE 'TRANSLATE';
ALTER TYPE "StudyMode" ADD VALUE 'PRONUNCIATION';

-- AlterTable
ALTER TABLE "ReviewLog" ADD COLUMN     "points" INTEGER;

-- AlterTable
ALTER TABLE "StudySession" ADD COLUMN     "score" INTEGER;
