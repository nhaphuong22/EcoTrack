const path = require('path');
const backendEnvPath = path.resolve(__dirname, '../.env');
const rootEnvPath = path.resolve(__dirname, '../../.env');
require('dotenv').config({ path: backendEnvPath });

const { randomBytes } = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { hashPassword } = require('../src/services/authService');
const { upsertEnvVars } = require('./lib/envFile.cjs');

const prisma = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const email = arg('--email', process.env.DEMO_MANAGER_EMAIL || 'manager@ecotrack.local').trim().toLowerCase();
  const buildingId = arg('--building', process.env.DEMO_MANAGER_BUILDING || 'office_tower_01');
  const envPassword = (process.env.DEMO_MANAGER_PASSWORD || '').trim();

  if (!(await prisma.building.findUnique({ where: { id: buildingId } }))) {
    throw new Error('Building does not exist. Start the backend once first.');
  }

  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    const password = envPassword || randomBytes(24).toString('base64url');
    user = await prisma.user.create({
      data: { email, name: 'EcoTrack Manager', password_hash: await hashPassword(password) },
    });
    upsertEnvVars([backendEnvPath, rootEnvPath], {
      DEMO_MANAGER_EMAIL: email,
      DEMO_MANAGER_PASSWORD: password,
      DEMO_MANAGER_BUILDING: buildingId,
    });
    console.log('Created manager login. Credentials stored in backend/.env (DEMO_MANAGER_EMAIL / DEMO_MANAGER_PASSWORD).');
  } else if (envPassword) {
    await prisma.user.update({
      where: { id: user.id },
      data: { password_hash: await hashPassword(envPassword) },
    });
    upsertEnvVars([backendEnvPath, rootEnvPath], {
      DEMO_MANAGER_EMAIL: email,
      DEMO_MANAGER_PASSWORD: envPassword,
      DEMO_MANAGER_BUILDING: buildingId,
    });
    console.log('Updated manager password from backend/.env.');
  }

  await prisma.buildingStaff.upsert({
    where: { building_id_user_id: { building_id: buildingId, user_id: user.id } },
    update: {},
    create: { building_id: buildingId, user_id: user.id, role: 'MANAGER' },
  });
  console.log(`Granted building manager access for ${email} on ${buildingId}. No platform administrator privileges granted.`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
