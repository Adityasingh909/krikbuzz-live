-- AlterTable
ALTER TABLE "Ball" ADD COLUMN     "batterName" TEXT,
ADD COLUMN     "bowlerName" TEXT;

-- CreateIndex
CREATE INDEX "Ball_matchId_innings_batterName_idx" ON "Ball"("matchId", "innings", "batterName");
