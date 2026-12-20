-- CreateEnum
CREATE TYPE "ClassResourceType" AS ENUM ('FOLDER', 'DECK', 'PATH_DECK');

-- AlterTable
ALTER TABLE "Deck" ADD COLUMN     "icon" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "correctMemeId" TEXT,
ADD COLUMN     "typingSoundId" TEXT,
ADD COLUMN     "wrongMemeId" TEXT,
ADD COLUMN     "wrongSoundId" TEXT;

-- CreateTable
CREATE TABLE "ClassResource" (
    "id" UUID NOT NULL,
    "classId" UUID NOT NULL,
    "type" "ClassResourceType" NOT NULL,
    "folderId" UUID,
    "deckId" UUID,
    "pathId" UUID,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassResource_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassResource_folderId_idx" ON "ClassResource"("folderId");

-- CreateIndex
CREATE INDEX "ClassResource_deckId_idx" ON "ClassResource"("deckId");

-- CreateIndex
CREATE INDEX "ClassResource_pathId_idx" ON "ClassResource"("pathId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassResource_classId_folderId_key" ON "ClassResource"("classId", "folderId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassResource_classId_deckId_key" ON "ClassResource"("classId", "deckId");

-- AddForeignKey
ALTER TABLE "ClassResource" ADD CONSTRAINT "ClassResource_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassResource" ADD CONSTRAINT "ClassResource_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "Folder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassResource" ADD CONSTRAINT "ClassResource_deckId_fkey" FOREIGN KEY ("deckId") REFERENCES "Deck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassResource" ADD CONSTRAINT "ClassResource_pathId_fkey" FOREIGN KEY ("pathId") REFERENCES "LearningPath"("id") ON DELETE CASCADE ON UPDATE CASCADE;
