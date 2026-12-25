-- AlterEnum
BEGIN;
CREATE TYPE "UserRole_new" AS ENUM ('FAN', 'ADMIN');
ALTER TABLE "public"."User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User" ALTER COLUMN "role" TYPE "UserRole_new" USING ("role"::text::"UserRole_new");
ALTER TYPE "UserRole" RENAME TO "UserRole_old";
ALTER TYPE "UserRole_new" RENAME TO "UserRole";
DROP TYPE "public"."UserRole_old";
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'FAN';
COMMIT;

-- DropIndex
DROP INDEX "Ball_matchId_innings_overNumber_ballNumber_sequence_key";

-- AlterTable
ALTER TABLE "Ball" ADD COLUMN     "cycle" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "isLegal" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "currentCycle" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "maxOvers" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "nextSequence" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "targetRuns" INTEGER,
ADD COLUMN     "teamAExtras" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "teamALegalBalls" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "teamBExtras" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "teamBLegalBalls" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'FAN';

-- CreateIndex
CREATE INDEX "Ball_matchId_cycle_sequence_idx" ON "Ball"("matchId", "cycle", "sequence");

-- CreateIndex
CREATE INDEX "Ball_matchId_sequence_idx" ON "Ball"("matchId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_sequence_key" ON "Ball"("matchId", "sequence");
