-- AlterTable
ALTER TABLE "LearningPath" ADD COLUMN     "difficulty" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "groupId" TEXT NOT NULL DEFAULT 'level',
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StudySession" ADD COLUMN     "pathId" UUID;

-- AddForeignKey
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_pathId_fkey" FOREIGN KEY ("pathId") REFERENCES "LearningPath"("id") ON DELETE SET NULL ON UPDATE CASCADE;
