import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env } from '../config/env';
import { disconnectDatabase, prisma } from '../config/prisma';

async function main(): Promise<void> {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is not configured. Create .env from .env.example first.');
  }

  console.log('1. Testing PostgreSQL connectivity...');
  const versionRows = await prisma.$queryRaw<Array<{ version: string }>>`SELECT version()`;
  const pgVersion = versionRows[0]?.version ?? 'unknown';
  console.log(`   Connected: ${pgVersion}`);

  console.log('2. Checking schema tables, foreign keys, unique constraints, and indexes...');
  const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `;
  const tableNames = tables.map((t) => t.table_name);
  for (const expected of ['User', 'Match', 'Ball', 'Prediction', 'ChatMessage']) {
    assert(tableNames.includes(expected), `Missing expected table "${expected}"`);
  }
  console.log(`   Tables present: ${tableNames.join(', ')}`);

  const foreignKeys = await prisma.$queryRaw<
    Array<{ table_name: string; constraint_name: string }>
  >`
    SELECT tc.table_name, tc.constraint_name
    FROM information_schema.table_constraints tc
    WHERE tc.table_schema = 'public' AND tc.constraint_type = 'FOREIGN KEY'
    ORDER BY tc.table_name, tc.constraint_name
  `;
  assert(foreignKeys.length >= 5, `Expected >= 5 foreign keys, found ${foreignKeys.length}`);
  console.log(`   Foreign keys verified (${foreignKeys.length})`);

  const uniqueConstraints = await prisma.$queryRaw<
    Array<{ tablename: string; indexname: string }>
  >`
    SELECT tablename, indexname
    FROM pg_indexes
    WHERE schemaname = 'public' AND indexdef LIKE 'CREATE UNIQUE INDEX%'
    ORDER BY tablename, indexname
  `;
  assert(
    uniqueConstraints.length >= 5,
    `Expected >= 5 unique indexes, found ${uniqueConstraints.length}`
  );
  console.log(`   Unique indexes verified (${uniqueConstraints.length})`);

  const allIndexes = await prisma.$queryRaw<Array<{ tablename: string; indexname: string }>>`
    SELECT tablename, indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
    ORDER BY tablename, indexname
  `;
  console.log(`   Total indexes in public schema: ${allIndexes.length}`);

  console.log('3. Running non-destructive read/write/delete verification...');
  const suffix = crypto.randomBytes(6).toString('hex');
  const testEmail = `__verify_${suffix}@krikbuzz.local`;
  const testUsername = `__verify_${suffix}`;
  const testExternalId = `__verify_match_${suffix}`;

  let createdUserId: string | null = null;
  let createdMatchId: string | null = null;

  try {
    const user = await prisma.user.create({
      data: {
        email: testEmail,
        username: testUsername,
        passwordHash: 'not-a-real-hash-verification-only',
        displayName: 'DB Verification Temp User',
      },
    });
    createdUserId = user.id;

    const match = await prisma.match.create({
      data: {
        externalId: testExternalId,
        title: `Verification Match ${suffix}`,
        format: 'T20',
        status: 'UPCOMING',
        teamAName: 'Team Alpha',
        teamAShort: 'ALP',
        teamBName: 'Team Beta',
        teamBShort: 'BET',
        scheduledAt: new Date(),
      },
    });
    createdMatchId = match.id;

    const ball = await prisma.ball.create({
      data: {
        matchId: match.id,
        innings: 1,
        overNumber: 1,
        ballNumber: 1,
        sequence: 1,
        batsmanName: 'Test Batter',
        bowlerName: 'Test Bowler',
        runsScored: 4,
        isBoundary: true,
        totalRuns: 4,
        totalWickets: 0,
      },
    });

    const prediction = await prisma.prediction.create({
      data: {
        matchId: match.id,
        userId: user.id,
        type: 'MATCH_WINNER',
        predictedValue: 'ALP',
        targetOver: 0,
      },
    });

    const chatMessage = await prisma.chatMessage.create({
      data: {
        matchId: match.id,
        userId: user.id,
        content: 'Temporary verification message',
      },
    });

    const readBackMatch = await prisma.match.findUnique({
      where: { id: match.id },
      include: { balls: true, predictions: true, chatMessages: true },
    });

    assert(readBackMatch !== null, 'Failed to read back created Match');
    assert.equal(readBackMatch.balls.length, 1);
    assert.equal(readBackMatch.balls[0]?.id, ball.id);
    assert.equal(readBackMatch.predictions.length, 1);
    assert.equal(readBackMatch.predictions[0]?.id, prediction.id);
    assert.equal(readBackMatch.chatMessages.length, 1);
    assert.equal(readBackMatch.chatMessages[0]?.id, chatMessage.id);

    console.log('   Write & relational read succeeded across User, Match, Ball, Prediction, ChatMessage.');

    console.log('4. Verifying unique and foreign key constraints enforcement...');
    let uniqueRejected = false;
    try {
      await prisma.user.create({
        data: {
          email: testEmail,
          username: `${testUsername}_dup`,
          passwordHash: 'not-a-real-hash-verification-only',
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        uniqueRejected = true;
      } else {
        throw error;
      }
    }
    assert(uniqueRejected, 'Expected duplicate User.email to fail with P2002');

    let fkRejected = false;
    try {
      await prisma.ball.create({
        data: {
          matchId: `nonexistent_${suffix}`,
          innings: 1,
          overNumber: 1,
          ballNumber: 2,
          sequence: 1,
          batsmanName: 'Test Batter',
          bowlerName: 'Test Bowler',
          totalRuns: 0,
          totalWickets: 0,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        fkRejected = true;
      } else {
        throw error;
      }
    }
    assert(fkRejected, 'Expected Ball with invalid matchId to fail with P2003');
    console.log('   Unique constraint (P2002) and foreign key constraint (P2003) verified.');
  } finally {
    if (createdMatchId) {
      await prisma.match.deleteMany({ where: { id: createdMatchId } });
    }
    if (createdUserId) {
      await prisma.user.deleteMany({ where: { id: createdUserId } });
    }
    console.log('   Temporary verification records cleaned up.');
  }

  console.log('DATABASE VERIFICATION PASSED');
}

main()
  .catch((error) => {
    console.error('DATABASE VERIFICATION FAILED:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
