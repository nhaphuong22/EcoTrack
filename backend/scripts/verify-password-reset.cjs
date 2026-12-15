require('dotenv').config();
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const db = require('../src/db');
const { hashPassword, startSession, verifyPassword } = require('../src/services/authService');
const mail = require('../src/services/mailService');
const { requestReset, resetPassword } = require('../src/services/passwordReset');

async function verify() {
  assert(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname));
  process.env.RESET_MAIL_PREVIEW = 'false';
  const emails = [];
  mail.useTransport({ sendMail: async (message) => emails.push(message) });
  const email = randomUUID() + '@example.test';
  const user = await db.user.create({ data: { email, name: 'Reset test', password_hash: await hashPassword(randomUUID()) } });
  const token = () => emails.at(-1).text.match(/#reset=([a-f0-9]{64})/)[1];
  try {
    await startSession(user.id);
    await requestReset('missing-' + email);
    assert.equal(emails.length, 0);
    await requestReset(email);
    const first = token();
    await requestReset(email);
    assert.equal(await resetPassword(first, randomUUID()), false);
    const where = { user_id: user.id };
    await db.passwordReset.update({ where, data: { expires_at: new Date(0) } });
    assert.equal(await resetPassword(token(), randomUUID()), false);
    await requestReset(email);
    const password = randomUUID();
    const results = await Promise.all([resetPassword(token(), password), resetPassword(token(), password)]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await db.authSession.count({where}), 0);
    assert.equal(await db.passwordReset.count({where}), 0);
    const updated = await db.user.findUnique({where:{id:user.id}});
    assert(await verifyPassword(password, updated.password_hash));
    console.log('Reset, expiry, replacement, concurrent reuse, session revocation and new hash verified.');
  } finally {
    await db.user.delete({where:{id:user.id}});
    mail.resetTransport();
  }
}
verify().finally(() => db.$disconnect());
