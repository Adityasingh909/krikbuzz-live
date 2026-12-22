const bcrypt = require('bcryptjs');
const env = require('../src/config/env');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');

async function seed() {
  const prisma = getPrismaClient();
  if (!prisma) {
    throw new Error('DATABASE_URL is required to run the seed script.');
  }

  await prisma.$transaction(async (tx) => {
    await tx.match.upsert({
      where: { id: 'demo' },
      update: {},
      create: {
        id: 'demo',
        title: 'India vs Australia — Live Demo T20',
        status: 'LIVE',
        currentInnings: 1,
      },
    });

    await tx.matchState.upsert({
      where: { matchId: 'demo' },
      update: {},
      create: {
        matchId: 'demo',
        innings: 1,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: 0,
      },
    });

    await tx.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId: 'demo',
          inningsNumber: 1,
        },
      },
      update: {},
      create: {
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'IN_PROGRESS',
      },
    });
  });

  console.log('[Seed] Verified demo match, initial state, and initial innings.');

  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  const adminName = (process.env.ADMIN_NAME || 'Admin').trim();

  if (adminEmail && adminPassword) {
    if (adminPassword.length < 8) {
      throw new Error(
        'ADMIN_PASSWORD must be at least 8 characters when seeding an admin user.'
      );
    }

    const passwordHash = await bcrypt.hash(adminPassword, 10);
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: {},
      create: {
        name: adminName || 'Admin',
        email: adminEmail,
        passwordHash,
        role: 'ADMIN',
      },
    });
    console.log(`[Seed] Verified optional ADMIN user for ${adminEmail}.`);
  } else {
    console.log(
      '[Seed] Skipping optional ADMIN seed (ADMIN_EMAIL / ADMIN_PASSWORD not set).'
    );
  }

  // Keep reference to env loaded cleanly for consistent dotenv initialization.
  if (!env.databaseUrl) {
    throw new Error('Missing DATABASE_URL after environment initialization.');
  }
}

if (require.main === module) {
  seed()
    .catch((error) => {
      console.error('[Seed] Failed:', error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await disconnectDatabase();
    });
}

module.exports = { seed };
