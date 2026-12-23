-- AlterEnum
ALTER TYPE "AICommentaryStatus" ADD VALUE 'PROCESSING';

-- AlterTable
ALTER TABLE "AICommentary" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "maxAttempts" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "content" SET DEFAULT '';

-- CreateIndex
CREATE INDEX "AICommentary_status_nextRunAt_idx" ON "AICommentary"("status", "nextRunAt");

-- CreateIndex
CREATE INDEX "AICommentary_status_lockedAt_idx" ON "AICommentary"("status", "lockedAt");
