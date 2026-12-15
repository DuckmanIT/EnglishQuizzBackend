-- AlterTable
ALTER TABLE "UserSettings" ADD COLUMN     "examDate" DATE,
ADD COLUMN     "examName" TEXT,
ADD COLUMN     "speechRate" DOUBLE PRECISION NOT NULL DEFAULT 1,
ADD COLUMN     "speechVoice" TEXT;
