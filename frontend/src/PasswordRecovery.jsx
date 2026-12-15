import { useState } from 'react';
import { ArrowLeft, KeyRound, MailCheck, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { LoginLayout } from './LoginPage';
import { accountApi } from './services/api';

export default function PasswordRecovery({ email: initialEmail = '', token, onBack }) {
  const [step, setStep] = useState(
    token === undefined ? 'request' : /^[a-f0-9]{64}$/.test(token) ? 'reset' : 'expired',
  );
  const [email, setEmail] = useState(initialEmail);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = step === 'request';
  const reset = step === 'reset';
  const [title, description] = {
    request: ['Quên mật khẩu?', 'Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.'],
    sent: [
      'Kiểm tra email',
      'Nếu email này thuộc tài khoản có mật khẩu, bạn sẽ nhận được liên kết có hiệu lực trong 15 phút. Hãy kiểm tra cả thư rác.',
    ],
    reset: [
      'Đặt mật khẩu mới',
      'Dùng từ 10 đến 128 ký tự. Sau khi đổi, bạn cần đăng nhập lại trên mọi thiết bị.',
    ],
    expired: [
      'Liên kết không hợp lệ',
      'Liên kết có thể đã hết hạn hoặc đã được sử dụng. Hãy yêu cầu một liên kết mới.',
    ],
    success: ['Đã đổi mật khẩu', 'Bạn có thể đăng nhập bằng mật khẩu mới.'],
  }[step];
  const Icon = step === 'sent' ? MailCheck : step === 'success' ? CheckCircle2 : KeyRound;
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = event.currentTarget.elements;
    if (reset && fields.password.value !== fields.confirm.value) {
      fields.confirm.focus();
      return setError('Hai mật khẩu chưa khớp.');
    }
    setBusy(true);
    setError('');
    try {
      if (request) await accountApi.post('/api/v1/auth/forgot-password', { email: email.trim() });
      else await accountApi.post('/api/v1/auth/reset-password', { token, password: fields.password.value });
      setStep(request ? 'sent' : 'success');
    } catch (err) {
      const status = err.response?.status;
      if (reset && status === 400) setStep('expired');
      else if (status === 429) setError('Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.');
      else if (request && status === 503)
        setError('Dịch vụ gửi email chưa sẵn sàng. Vui lòng liên hệ quản trị viên.');
      else if (request && [400, 422].includes(status)) setError('Vui lòng kiểm tra địa chỉ email.');
      else setError('Chưa thể xử lý yêu cầu. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }
  const primary =
    'w-full rounded-xl bg-shell py-3.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-60';
  const field =
    'mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-base font-normal focus:border-teal-700 focus:outline-teal-700';
  return (
    <LoginLayout>
      <div className="mb-6 inline-flex rounded-2xl bg-teal-50 p-4 text-teal-800">
        <Icon size={28} />
      </div>
      <div aria-live="polite">
        <h1 className="text-3xl font-bold tracking-tight text-shell">{title}</h1>
        <p className="mb-6 mt-3 leading-relaxed text-muted">{description}</p>
      </div>
      {request || reset ? (
        <form onSubmit={submit} className="space-y-5" onChange={() => setError('')}>
          {request ? (
            <label className="block text-sm font-semibold">
              Email
              <input
                className={field}
                type="email"
                required
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ban@example.com"
                readOnly={busy}
              />
            </label>
          ) : (
            ['password', 'confirm'].map((name, i) => (
              <div key={name}>
                <label htmlFor={name} className="text-sm font-semibold">
                  {i ? 'Xác nhận mật khẩu' : 'Mật khẩu mới'}
                </label>
                <div className="relative">
                  <input
                    className={field + ' pr-12'}
                    type={visible ? 'text' : 'password'}
                    id={name}
                    name={name}
                    required
                    minLength={10}
                    maxLength={128}
                    autoComplete="new-password"
                    readOnly={busy}
                  />
                  {i === 0 && (
                    <button
                      type="button"
                      className="absolute right-0 top-2 p-4 text-muted"
                      aria-label={visible ? 'Ẩn cả hai mật khẩu' : 'Hiện cả hai mật khẩu'}
                      onClick={() => setVisible(!visible)}
                    >
                      {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
          )}
          <button className={primary} disabled={busy}>
            {busy ? 'Đang xử lý…' : request ? 'Gửi liên kết' : 'Lưu mật khẩu mới'}
          </button>
        </form>
      ) : (
        step !== 'success' && (
          <button className={primary} onClick={() => setStep('request')}>
            {step === 'sent' ? 'Gửi lại hoặc đổi email' : 'Yêu cầu liên kết mới'}
          </button>
        )
      )}
      <button
        disabled={busy}
        onClick={onBack}
        className={
          step === 'success'
            ? primary
            : 'mt-6 flex w-full items-center justify-center gap-2 text-sm font-semibold text-teal-800 hover:underline'
        }
      >
        {step !== 'success' && <ArrowLeft size={16} />}Quay lại đăng nhập
      </button>
    </LoginLayout>
  );
}
