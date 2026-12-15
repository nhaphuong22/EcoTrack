import { it, expect, afterEach, vi } from 'vitest';
import mail from '../src/services/mailService';
afterEach(() => {
  mail.resetTransport();
  vi.unstubAllEnvs();
});
it('rejects placeholder sender credentials', async () => {
  vi.stubEnv('RESET_MAIL_PREVIEW', 'false');
  vi.stubEnv('SMTP_HOST', 'smtp.gmail.com');
  vi.stubEnv('SMTP_FROM', 'your-mailbox@gmail.com');
  expect(await mail.canSendReset()).toBe(false);
});
it('blocks failed SMTP authentication and verifies a replacement transport once', async () => {
  vi.stubEnv('RESET_MAIL_PREVIEW', 'false');
  mail.useTransport({verify: vi.fn().mockRejectedValue({code:'EAUTH'})});
  expect(await mail.canSendReset()).toBe(false);
  const verify = vi.fn().mockResolvedValue(true);
  const sendMail = vi.fn().mockResolvedValue({});
  mail.useTransport({verify,sendMail});
  expect(await mail.canSendReset()).toBe(true);
  expect(await mail.canSendReset()).toBe(true);
  expect(verify).toHaveBeenCalledTimes(1);
  await mail.sendPasswordReset('demo@example.test', 'a'.repeat(64));
  expect(sendMail.mock.calls[0][0].text).toContain('#reset=' + 'a'.repeat(64));
});
