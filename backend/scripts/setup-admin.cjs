const path = require('path');
const backendEnvPath = path.resolve(__dirname, '../.env');
const rootEnvPath = path.resolve(__dirname, '../../.env');
require('dotenv').config({ path: backendEnvPath });

const { randomBytes } = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { z } = require('zod');
const { hashPassword } = require('../src/services/authService');
const { upsertEnvVars } = require('./lib/envFile.cjs');

const prisma = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf('--email');
  const rawEmail = index >= 0 ? args[index + 1] : (process.env.DEMO_ADMIN_EMAIL || 'admin@ecotrack.local');
  const email = z.string().email().max(254).parse(rawEmail).trim().toLowerCase();
  const envPassword = (process.env.DEMO_ADMIN_PASSWORD || '').trim();
  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    const data = { is_platform_admin: true };
    if (envPassword) data.password_hash = await hashPassword(envPassword);
    await prisma.user.update({ where: { id: existing.id }, data });
    upsertEnvVars([backendEnvPath, rootEnvPath], {
      DEMO_ADMIN_EMAIL: email,
      ...(envPassword ? { DEMO_ADMIN_PASSWORD: envPassword } : {}),
    });
    console.log(
      envPassword
        ? 'Platform administrator access granted and password synced from backend/.env.'
        : 'Platform administrator access granted. Existing password preserved.'
    );
    return;
  }

  const password = envPassword || randomBytes(24).toString('base64url');
  await prisma.user.create({
    data: {
      email,
      name: 'EcoTrack Administrator',
      password_hash: await hashPassword(password),
      is_platform_admin: true,
    },
  });
  upsertEnvVars([backendEnvPath, rootEnvPath], {
    DEMO_ADMIN_EMAIL: email,
    DEMO_ADMIN_PASSWORD: password,
  });
  console.log('Platform administrator created. Credentials stored in backend/.env (DEMO_ADMIN_EMAIL / DEMO_ADMIN_PASSWORD).');
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
