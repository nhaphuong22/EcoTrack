const nodemailer = require('nodemailer');

// Outbound email is optional infrastructure. Without SMTP settings the portal
// keeps working: the invitation token is still returned so an operator can
// share it by hand, and the API reports email_sent=false.
const truthy = (value) => ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
const isConfigured = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);

let cached = null;
let injected = null;
// Lets a caller supply its own transporter (a captured transport in tests, or a
// provider SDK later) in place of the SMTP one built from the environment.
function useTransport(transporter) { injected = transporter; cached = null; }
function transport() {
  if (injected) return injected;
  if (cached) return cached;
  const port = Number(process.env.SMTP_PORT || 587);
  cached = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // Port 465 speaks TLS from the first byte; 587 upgrades with STARTTLS.
    secure: process.env.SMTP_SECURE ? truthy(process.env.SMTP_SECURE) : port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return cached;
}
// Tests and a transport swap after a config change both need this.
function resetTransport() { cached = null; injected = null; }

const escape = (value) => String(value ?? '').replace(/[&<>"']/g,
  (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

function inviteUrl(token) {
  const base = (process.env.APP_FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim();
  const url = new URL(base);
  url.searchParams.set('invite_token', token);
  return url.toString();
}
const formatDeadline = (expiresAt) => new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh',
}).format(expiresAt instanceof Date ? expiresAt : new Date(expiresAt));

function invitationTemplate({ householdName, unitCode, buildingName, inviterName, role, token, expiresAt }) {
  const link = inviteUrl(token);
  const deadline = formatDeadline(expiresAt);
  const roleLabel = role === 'OWNER' ? 'Chủ hộ' : 'Thành viên';
  const place = [unitCode && `Căn ${unitCode}`, buildingName].filter(Boolean).join(' · ');
  const subject = `[EcoTrack] Lời mời tham gia hộ gia đình ${householdName}`;
  const text = [
    'Xin chào,',
    '',
    `${inviterName} đã mời bạn tham gia hộ gia đình "${householdName}"${place ? ` (${place})` : ''} trên EcoTrack với vai trò ${roleLabel}.`,
    '',
    `Nhấn vào liên kết sau để nhận lời mời: ${link}`,
    '',
    `Hoặc đăng nhập EcoTrack và dán mã mời này: ${token}`,
    '',
    `Lời mời có hiệu lực đến ${deadline} và chỉ dùng được cho chính email này.`,
    'Nếu bạn không mong đợi email này, vui lòng bỏ qua.',
    '',
    'EcoTrack — Hệ thống quản trị năng lượng tòa nhà thông minh',
  ].join('\n');
  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f4f6f5;padding:24px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#16211d">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe5e2;border-radius:12px">
      <tr><td style="padding:24px 28px 8px">
        <p style="margin:0;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#2f7a5a">EcoTrack</p>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.35">Lời mời tham gia hộ gia đình ${escape(householdName)}</h1>
      </td></tr>
      <tr><td style="padding:8px 28px 0;font-size:15px;line-height:1.6">
        <p style="margin:0 0 12px"><strong>${escape(inviterName)}</strong> đã mời bạn tham gia hộ gia đình
        <strong>${escape(householdName)}</strong>${place ? ` (${escape(place)})` : ''} với vai trò <strong>${escape(roleLabel)}</strong>.</p>
        <p style="margin:0 0 20px">Sau khi nhận lời mời, bạn có thể xem dữ liệu tiêu thụ điện của hộ mình kể từ thời điểm tham gia.</p>
        <p style="margin:0 0 20px"><a href="${escape(link)}" style="display:inline-block;background:#2f7a5a;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">Nhận lời mời</a></p>
        <p style="margin:0 0 6px;font-size:13px;color:#4c5a55">Hoặc đăng nhập EcoTrack rồi dán mã mời:</p>
        <p style="margin:0 0 20px;font-family:Consolas,monospace;font-size:13px;word-break:break-all;background:#f4f6f5;border:1px solid #dfe5e2;border-radius:8px;padding:10px">${escape(token)}</p>
        <p style="margin:0 0 4px;font-size:13px;color:#4c5a55">Hiệu lực đến <strong>${escape(deadline)}</strong> và chỉ dùng được cho chính email này.</p>
        <p style="margin:0 0 24px;font-size:13px;color:#4c5a55">Nếu bạn không mong đợi email này, vui lòng bỏ qua.</p>
      </td></tr>
      <tr><td style="padding:0 28px 24px;border-top:1px solid #dfe5e2">
        <p style="margin:16px 0 0;font-size:12px;color:#77857f">EcoTrack — Hệ thống quản trị năng lượng tòa nhà thông minh</p>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
  return { subject, text, html, link };
}

async function sendInvitationEmail(payload) {
  const content = invitationTemplate(payload);
  if (!isConfigured()) {
    // Developer convenience: the link is visible in the server log instead.
    console.warn(`[mail] SMTP chưa cấu hình, không gửi được lời mời tới ${payload.to}. Liên kết: ${content.link}`);
    return { sent: false, reason: 'smtp_not_configured', detail: 'SMTP_HOST/SMTP_FROM chưa được cấu hình.', link: content.link };
  }
  try {
    await transport().sendMail({
      from: process.env.SMTP_FROM,
      to: payload.to,
      replyTo: process.env.SMTP_REPLY_TO || undefined,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return { sent: true, link: content.link };
  } catch (error) {
    // An invitation that exists but was not delivered is still usable by hand,
    // so a transport failure must not roll the request back.
    console.error(`[mail] Gửi lời mời tới ${payload.to} thất bại: ${error.message}`);
    // The column is bounded, and a transport message can be arbitrarily long.
    return { sent: false, reason: 'send_failed', detail: String(error.message || error).slice(0, 300), link: content.link };
  }
}

function anomalyAlertTemplate({ anomaly, recipientName, recipientRoleLabel, operatorNote }) {
  const sev = String(anomaly.severity || 'CRITICAL').toUpperCase();
  const sevLabel = sev === 'CRITICAL' ? 'NGHIÊM TRỌNG' : sev === 'MEDIUM' ? 'CẢNH BÁO TRUNG BÌNH' : 'THÔNG BÁO';
  const place = anomaly.subsystem || anomaly.building_id || 'Hệ thống EcoTrack';
  const timeText = formatDeadline(anomaly.timestamp || new Date());
  const dashboardUrl = (process.env.APP_FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim();
  const subject = `[EcoTrack - ${sevLabel}] Sự cố năng lượng tại ${place}`;
  const detailText = anomaly.description || 'Phát hiện mức tiêu thụ điện hoặc nhiệt độ vượt ngưỡng an toàn.';
  const actionText = operatorNote || anomaly.suggested_action || 'Vui lòng kiểm tra hiện trường và xác nhận xử lý trên hệ thống.';

  const text = [
    `Xin chào ${recipientName || recipientRoleLabel || 'Quản lý'},`,
    '',
    `EcoTrack vừa phát hiện sự cố mức ${sevLabel} tại ${place} lúc ${timeText}.`,
    `- Mô tả: ${detailText}`,
    anomaly.delta_kwh != null ? `- Mức vượt ngưỡng: +${Number(anomaly.delta_kwh).toFixed(2)} kWh` : null,
    anomaly.outdoor_temp_c != null ? `- Nhiệt độ ghi nhận: ${anomaly.outdoor_temp_c}°C` : null,
    anomaly.estimated_waste_vnd != null ? `- Lãng phí ước tính: ${Number(anomaly.estimated_waste_vnd).toLocaleString('vi-VN')} VNĐ/giờ` : null,
    `- Phương án / Khuyến nghị: ${actionText}`,
    '',
    `Truy cập ngay bảng điều khiển để xử lý: ${dashboardUrl}`,
  ].filter((line) => line !== null).join('\n');

  const html = `<!doctype html><html lang="vi"><body style="margin:0;background:#f7f2f2;padding:24px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#16211d">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:2px solid #b9222c;border-radius:12px">
      <tr><td style="background:#b9222c;color:#ffffff;padding:18px 24px;border-radius:10px 10px 0 0">
        <p style="margin:0;font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.9">EcoTrack Cảnh Báo Khẩn</p>
        <h1 style="margin:6px 0 0;font-size:18px;line-height:1.35">[${escape(sevLabel)}] ${escape(place)}</h1>
      </td></tr>
      <tr><td style="padding:20px 24px;font-size:14px;line-height:1.6">
        <p style="margin:0 0 12px">Xin chào <strong>${escape(recipientName || recipientRoleLabel || 'Quản lý')}</strong>,</p>
        <p style="margin:0 0 12px">${escape(detailText)}</p>
        <ul style="margin:0 0 16px;padding-left:18px;color:#334642">
          <li><strong>Thời điểm:</strong> ${escape(timeText)}</li>
          ${anomaly.delta_kwh != null ? `<li><strong>Vượt ngưỡng:</strong> +${escape(Number(anomaly.delta_kwh).toFixed(2))} kWh</li>` : ''}
          ${anomaly.outdoor_temp_c != null ? `<li><strong>Nhiệt độ:</strong> ${escape(anomaly.outdoor_temp_c)}°C</li>` : ''}
          ${anomaly.estimated_waste_vnd != null ? `<li><strong>Lãng phí ước tính:</strong> ${escape(Number(anomaly.estimated_waste_vnd).toLocaleString('vi-VN'))} VNĐ/giờ</li>` : ''}
        </ul>
        <p style="margin:0 0 18px;padding:12px;background:#fef2d6;border-radius:8px;color:#8f5400"><strong>Phương án xử lý:</strong> ${escape(actionText)}</p>
        <p style="margin:0"><a href="${escape(dashboardUrl)}" style="display:inline-block;background:#b9222c;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600">Mở EcoTrack xử lý ngay</a></p>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;

  return { subject, text, html };
}

function isLocalDemoEmail(email) {
  return /\.(local|test|invalid)$/i.test(String(email || '').trim());
}

async function sendAnomalyAlertEmail(payload) {
  const { to } = payload;
  const content = anomalyAlertTemplate(payload);
  if (isLocalDemoEmail(to)) {
    console.warn(`[alert] Đã ghi nhận cảnh báo nội bộ cho ${to} (domain demo .local): ${content.subject}`);
    return { sent: false, reason: 'local_demo_recipient', to };
  }
  if (!isConfigured()) {
    console.warn(`[alert] SMTP chưa cấu hình, bỏ qua gửi email tới ${to}: ${content.subject}`);
    return { sent: false, reason: 'smtp_not_configured', to };
  }
  try {
    await transport().sendMail({
      from: process.env.SMTP_FROM,
      to,
      replyTo: process.env.SMTP_REPLY_TO || undefined,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return { sent: true, to };
  } catch (error) {
    console.error(`[alert] Gửi cảnh báo tới ${to} thất bại: ${error.message}`);
    return { sent: false, reason: 'send_failed', detail: String(error.message || error).slice(0, 200), to };
  }
}

module.exports = {
  sendInvitationEmail,
  invitationTemplate,
  sendAnomalyAlertEmail,
  anomalyAlertTemplate,
  inviteUrl,
  isConfigured,
  useTransport,
  resetTransport,
};
