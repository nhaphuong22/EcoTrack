const { randomBytes } = require('crypto');
const prisma = require('../db');
const { hashPassword, hashToken } = require('./authService');
const { sendPasswordReset } = require('./mailService');

async function requestReset(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user?.active || !user.password_hash) return;
  const token = randomBytes(32).toString('hex');
  const data = { token_hash: hashToken(token), expires_at: new Date(Date.now() + 15 * 60000) };
  await prisma.passwordReset.upsert({
    where: { user_id: user.id }, create: { user_id: user.id, ...data }, update: data,
  });
  try {
    await sendPasswordReset(email, token);
  } catch (error) {
    await prisma.passwordReset.deleteMany({ where: { token_hash: data.token_hash } });
    throw error;
  }
}

async function resetPassword(token, password) {
  const token_hash = hashToken(token);
  const reset = await prisma.passwordReset.findUnique({ where: { token_hash } });
  if (!reset || reset.expires_at <= new Date()) return false;
  const password_hash = await hashPassword(password);
  return prisma.$transaction(async (tx) => {
    const consumed = await tx.passwordReset.deleteMany({
      where: { token_hash, user_id: reset.user_id, expires_at: { gt: new Date() } },
    });
    if (!consumed.count) return false;
    const user = await tx.user.updateMany({
      where: { id: reset.user_id, active: true, password_hash: { not: null } }, data: { password_hash },
    });
    if (!user.count) return false;
    await tx.authSession.deleteMany({ where: { user_id: reset.user_id } });
    return true;
  });
}

module.exports = { requestReset, resetPassword };
