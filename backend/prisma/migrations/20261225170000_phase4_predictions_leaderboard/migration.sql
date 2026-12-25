-- AlterEnum
ALTER TYPE "PredictionStatus" ADD VALUE 'SCORED';

-- DropIndex
DROP INDEX "Prediction_matchId_userId_type_targetOver_key";

-- AlterTable
ALTER TABLE "Prediction" ADD COLUMN     "actualRuns" INTEGER,
ADD COLUMN     "cycle" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "innings" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "Prediction_matchId_cycle_status_idx" ON "Prediction"("matchId", "cycle", "status");

-- CreateIndex
CREATE INDEX "Prediction_matchId_cycle_innings_targetOver_status_idx" ON "Prediction"("matchId", "cycle", "innings", "targetOver", "status");

-- CreateIndex
CREATE INDEX "Prediction_matchId_userId_status_idx" ON "Prediction"("matchId", "userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Prediction_matchId_cycle_userId_type_innings_targetOver_key" ON "Prediction"("matchId", "cycle", "userId", "type", "innings", "targetOver");
