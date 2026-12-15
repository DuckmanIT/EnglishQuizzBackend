-- AlterTable
ALTER TABLE "StudySession" ADD COLUMN     "coinsCapped" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isPractice" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StudyHint" (
    "sessionId" UUID NOT NULL,
    "cardId" UUID NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "StudyHint_pkey" PRIMARY KEY ("sessionId","cardId")
);

-- CreateIndex
CREATE INDEX "StudyHint_cardId_idx" ON "StudyHint"("cardId");

-- AddForeignKey
ALTER TABLE "StudyHint" ADD CONSTRAINT "StudyHint_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StudySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyHint" ADD CONSTRAINT "StudyHint_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE;
