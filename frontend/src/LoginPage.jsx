import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, AlertCircle } from 'lucide-react';
import BrandMark from './components/layout/BrandMark';
import { API_BASE_URL } from './services/api';

function Skyline() {
  return (
    <svg aria-hidden="true" viewBox="0 0 600 330" className="w-full">
      <defs>
        <pattern id="windows" width="17" height="19" patternUnits="userSpaceOnUse">
          <rect width="11" height="12" rx="1" fill="#61cabc" opacity=".4" />
        </pattern>
        <linearGradient id="tower" x2="0" y2="1">
          <stop stopColor="#22766f" />
          <stop offset="1" stopColor="#07333b" />
        </linearGradient>
      </defs>
      <circle cx="365" cy="165" r="152" fill="#75e7c5" opacity=".08" />
      <circle cx="365" cy="165" r="125" fill="none" stroke="#93f8d8" opacity=".18" />
      <circle cx="431" cy="73" r="29" fill="#ffd276" />
      {[
        [8, 203, 72],
        [484, 169, 103],
        [105, 123, 120],
        [359, 140, 97],
        [220, 44, 122],
        [65, 239, 95],
        [306, 212, 124],
      ].map(([x, y, w], i) => (
        <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
          <path d={'M0 0l' + w + ' -20v' + (350 - y) + 'H0Z'} fill="url(#tower)" stroke="#509891" />
          <rect x="8" y="8" width={w - 16} height={322 - y} fill="url(#windows)" />
          {Array.from({ length: Math.floor((310 - y) / 19) }, (_, j) => (
            <rect
              key={j}
              x={8 + 17 * ((j * 7 + i) % Math.floor((w - 10) / 17))}
              y={8 + j * 19}
              width="11"
              height="12"
              rx="1"
              fill="#ffd276"
              opacity={j % 3 === 1 ? 0.3 : 0.95}
            />
          ))}
        </g>
      ))}
      <path
        d="M0 287L92 263 151 276 253 195 337 229 401 178 469 196 600 107"
        stroke="#8cfbd5"
        fill="none"
        strokeWidth="3"
      />
      <circle cx="401" cy="178" r="8" fill="#083c3f" stroke="#8cfbd5" strokeWidth="4" />
    </svg>
  );
}

export default function LoginPage({ onSubmit, onRegister, onForgot, busy, error, clearError }) {
  const [visible, setVisible] = useState(false);
  const [caps, setCaps] = useState(false);
  const [invalid, setInvalid] = useState({});
  function submit(event) {
    event.preventDefault();
    if (busy) return;
    const { email, password } = event.currentTarget.elements;
    const issues = {};
    if (!email.value.trim()) issues.email = 'Vui lòng nhập email.';
    else if (!email.validity.valid) issues.email = 'Địa chỉ email chưa đúng định dạng.';
    if (!password.value) issues.password = 'Vui lòng nhập mật khẩu.';
    else if (password.value.length < 10) issues.password = 'Mật khẩu cần ít nhất 10 ký tự.';
    setInvalid(issues);
    if (issues.email || issues.password) return (issues.email ? email : password).focus();
    onSubmit(event);
  }
  function change(event) {
    setInvalid({ ...invalid, [event.target.name]: undefined });
    if (error) clearError();
  }
  const input =
    'w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-12 text-base text-slate-900 focus:border-teal-700 focus:ring-4 focus:ring-teal-50 focus:outline-none aria-[invalid=true]:border-red-600';
  const checkCaps = (e) => setCaps(e.getModifierState('CapsLock'));
  return (
    <LoginLayout>
      <h1 className="text-4xl font-bold tracking-tight text-shell">Đăng nhập</h1>
      <p className="mb-7 mt-2 text-muted">Chào mừng bạn trở lại EcoTrack.</p>
      <form noValidate onSubmit={submit} onChange={change} aria-busy={busy} className="space-y-5">
        <div>
          <label htmlFor="login-email" className="text-sm font-semibold">
            Email
          </label>
          <div className="relative mt-2">
            <Mail size={19} aria-hidden className="absolute left-4 top-4 text-muted" />
            <input
              id="login-email"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              placeholder="ban@example.com"
              readOnly={busy}
              className={input}
              aria-invalid={!!invalid.email}
              aria-describedby={invalid.email ? 'email-error' : undefined}
            />
          </div>
          {invalid.email && (
            <p id="email-error" className="mt-1 text-sm text-red-700">
              {invalid.email}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="login-password" className="text-sm font-semibold">
            Mật khẩu
          </label>
          <div className="relative mt-2">
            <LockKeyhole size={19} aria-hidden className="absolute left-4 top-4 text-muted" />
            <input
              id="login-password"
              name="password"
              type={visible ? 'text' : 'password'}
              required
              maxLength={128}
              autoComplete="current-password"
              placeholder="Nhập mật khẩu"
              readOnly={busy}
              className={input}
              aria-invalid={!!invalid.password}
              aria-describedby={invalid.password ? 'password-error' : undefined}
              onKeyDown={checkCaps}
              onKeyUp={checkCaps}
              onBlur={() => setCaps(false)}
            />
            <button
              type="button"
              aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              onClick={() => setVisible(!visible)}
              className="absolute inset-y-0 right-0 px-4 text-muted hover:text-shell"
            >
              {visible ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          {invalid.password && (
            <p id="password-error" className="mt-1 text-sm text-red-700">
              {invalid.password}
            </p>
          )}
          {caps && (
            <p role="status" className="mt-1 text-sm text-amber-800">
              Caps Lock đang bật.
            </p>
          )}
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              disabled={busy}
              className="text-sm font-semibold text-teal-800 hover:underline"
              onClick={(e) => onForgot(e.currentTarget.form.elements.email.value)}
            >
              Quên mật khẩu?
            </button>
          </div>
        </div>
        {error && (
          <div role="alert" className="flex gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle size={18} className="shrink-0" />
            {error}
          </div>
        )}
        <button
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-shell py-3.5 font-semibold text-white transition hover:bg-teal-800 disabled:opacity-70"
        >
          {busy ? (
            <>
              <LoaderCircle size={18} className="motion-safe:animate-spin" />
              Đang đăng nhập…
            </>
          ) : (
            <>
              Đăng nhập <ArrowRight size={18} />
            </>
          )}
        </button>
      </form>
      <div className="my-5 flex items-center gap-4 text-sm text-muted">
        <hr className="flex-1" />
        hoặc
        <hr className="flex-1" />
      </div>
      <a
        href={busy ? undefined : API_BASE_URL + '/api/v1/auth/google/start'}
        aria-disabled={busy}
        className="flex items-center justify-center gap-3 rounded-xl border border-slate-300 py-3 font-semibold hover:bg-slate-50"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20">
          <path
            fill="#4285f4"
            d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8"
          />
          <path
            fill="#34a853"
            d="M12 24c3.2 0 5.9-1.1 8-2.9l-3.9-3A7.2 7.2 0 0 1 5.2 14.3h-4v3.1A12 12 0 0 0 12 24"
          />
          <path fill="#fbbc05" d="M5.2 14.3a7 7 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8z" />
          <path
            fill="#ea4335"
            d="M12 4.8c1.8 0 3.4.6 4.6 1.8L20.1 3A12 12 0 0 0 1.2 6.6l4 3.1A7.2 7.2 0 0 1 12 4.8"
          />
        </svg>
        Tiếp tục bằng Google
      </a>
      <button
        disabled={busy}
        onClick={onRegister}
        className="mt-7 w-full text-sm font-semibold text-teal-800 hover:underline"
      >
        Chưa có tài khoản? Đăng ký
      </button>
    </LoginLayout>
  );
}

export function LoginLayout({ children }) {
  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-2">
      <aside className="hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#125c59] to-[#042631] pt-12 text-white lg:flex">
        <div className="mx-auto w-4/5">
          <div className="flex items-center gap-3 text-2xl font-bold">
            <BrandMark size={34} />
            EcoTrack
          </div>
          <div className="mt-20 text-sm font-semibold uppercase tracking-[.16em] text-emerald-200">
            Quản lý năng lượng
          </div>
          <p className="mt-5 text-4xl font-bold leading-tight tracking-tight xl:text-5xl xl:leading-tight">
            Hiểu mức tiêu thụ.
            <br />
            <span className="text-emerald-200">Chủ động tiết kiệm.</span>
          </p>
          <p className="mt-5 max-w-md text-lg leading-relaxed text-teal-50">
            Theo dõi điện năng từng khu vực và nhận cảnh báo khi mức sử dụng thay đổi bất thường.
          </p>
        </div>
        <Skyline />
      </aside>
      <section className="flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-[400px]">
          <div className="mb-10 flex items-center gap-2 text-2xl font-bold text-shell lg:hidden">
            <BrandMark />
            EcoTrack
          </div>
          {children}
        </div>
      </section>
    </main>
  );
}
