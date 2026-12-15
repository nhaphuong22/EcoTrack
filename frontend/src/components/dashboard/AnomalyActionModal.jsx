import { useEffect, useRef, useState } from 'react';
import { X, AlertTriangle, CheckCircle2, BellRing, ShieldAlert, Clock, Send } from 'lucide-react';
import { updateAnomalyStatus, notifyAnomaly } from '../../services/api';

const ACTION_PRESETS = [
  {
    id: 'fire_cutoff',
    label: 'Ngắt CB khẩn cấp & kiểm tra chập cháy tủ điện',
    note: 'Đã điều phối kỹ thuật ngắt nhánh cấp điện, kiểm tra CB và nhiệt độ tủ điện tại hiện trường.',
    recommendedStatus: 'RESOLVED',
  },
  {
    id: 'hvac_dispatch',
    label: 'Điều phối kỹ thuật kiểm tra HVAC / Chiller & van gió',
    note: 'Đã cử kỹ thuật viên kiểm tra van gió AHU, lịch chạy Chiller và cân bằng lại phụ tải.',
    recommendedStatus: 'ACKNOWLEDGED',
  },
  {
    id: 'leak_check',
    label: 'Đo dòng rò RCD/ELCB & cô lập thiết bị rò điện',
    note: 'Đã kiểm tra thiết bị bảo vệ RCD và cô lập nhánh tải bị rò rỉ điện âm tường.',
    recommendedStatus: 'RESOLVED',
  },
  {
    id: 'resident_alert',
    label: 'Thông báo chủ căn hộ / nhắc tắt thiết bị quá tải',
    note: 'Đã phát cảnh báo tới chủ hộ và tắt các thiết bị tiêu thụ công suất lớn ngoài giờ.',
    recommendedStatus: 'RESOLVED',
  },
  {
    id: 'false_alarm',
    label: 'Báo động giả / Kiểm tra bình thường',
    note: 'Đã xác minh thiết bị vận hành bình thường, đóng cảnh báo giả.',
    recommendedStatus: 'IGNORED',
  },
];

const STATUS_BADGE = {
  OPEN: { label: 'Chưa xử lý', cls: 'chip-crit' },
  ACKNOWLEDGED: { label: 'Đang xử lý', cls: 'chip-warn' },
  RESOLVED: { label: 'Đã xử lý', cls: 'chip-ok' },
  IGNORED: { label: 'Đã bỏ qua', cls: 'chip-mute' },
};

export default function AnomalyActionModal({ anomaly, isOpen, onClose, onUpdated, canManage = true }) {
  const [note, setNote] = useState('');
  const [notifyUsers, setNotifyUsers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [error, setError] = useState('');
  const [localStatus, setLocalStatus] = useState(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (isOpen && anomaly) {
      setNote(anomaly.suggested_action || '');
      setNotifyUsers(true);
      setFeedback(null);
      setError('');
      setLocalStatus(anomaly.status || 'OPEN');
    }
  }, [isOpen, anomaly?.id]);

  useEffect(() => {
    if (anomaly?.status) {
      setLocalStatus(anomaly.status);
    }
  }, [anomaly?.status]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !anomaly) return null;

  const statusKey = String(localStatus || anomaly.status || 'OPEN').toUpperCase();
  const statusInfo = STATUS_BADGE[statusKey] || STATUS_BADGE.OPEN;
  const isCritical = String(anomaly.severity || '').toUpperCase() === 'CRITICAL';
  const isAcknowledged = statusKey === 'ACKNOWLEDGED';
  const isClosed = statusKey === 'RESOLVED' || statusKey === 'IGNORED';
  const canAcknowledge = statusKey === 'OPEN';
  const history = Array.isArray(anomaly.status_history) ? anomaly.status_history : [];

  async function handleStatusSubmit(nextStatus) {
    if (submitLockRef.current || statusKey === nextStatus || isClosed) return;
    if (nextStatus === 'ACKNOWLEDGED' && !canAcknowledge) return;

    submitLockRef.current = true;
    setSubmitting(true);
    setError('');
    setFeedback(null);
    try {
      const res = await updateAnomalyStatus(anomaly.id, {
        status: nextStatus,
        note: note.trim() || null,
        notify: notifyUsers,
      });
      const resolvedStatus = res.current_status || nextStatus;
      setLocalStatus(resolvedStatus);
      onUpdated?.(anomaly.id, {
        status: resolvedStatus,
        status_history: res.status_history || history,
      });
      const notifyMsg = res.notifications?.message ? ` ${res.notifications.message}` : '';
      const ignoredWarning = resolvedStatus === 'IGNORED'
        ? ' Nếu thiết bị ngoài hiện trường vẫn vượt ngưỡng, cảm biến sẽ tiếp tục giữ báo đỏ và nhắc lại sau ít giây.'
        : '';
      setFeedback(`Đã cập nhật trạng thái sang "${STATUS_BADGE[resolvedStatus]?.label || resolvedStatus}".${notifyMsg}${ignoredWarning}`);
      if (resolvedStatus === 'RESOLVED' || resolvedStatus === 'IGNORED') {
        setTimeout(() => onClose?.(), resolvedStatus === 'IGNORED' ? 1100 : 650);
      }
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Không thể cập nhật trạng thái sự cố.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleNotifyNow() {
    if (submitLockRef.current || isClosed) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setError('');
    setFeedback(null);
    try {
      const res = await notifyAnomaly(anomaly.id, note.trim() || null);
      if (res.status_history) {
        onUpdated?.(anomaly.id, { status_history: res.status_history });
      }
      setFeedback(res.message || 'Đã gửi cảnh báo tới quản lý và chủ căn hộ.');
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Không gửi được cảnh báo.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="anomaly-action-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border-2 border-crit/50 bg-panel shadow-[0_24px_60px_-20px_rgba(185,34,44,0.45)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-4 px-5 py-4 text-white ${isCritical ? 'bg-crit' : 'bg-warn'}`}>
          <div className="flex items-start gap-3">
            <ShieldAlert size={22} className="mt-0.5 shrink-0 animate-pulse" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider opacity-90">
                Xử lý sự cố &amp; phát cảnh báo
              </p>
              <h2 id="anomaly-action-title" className="text-lg font-bold leading-snug">
                {anomaly.subsystem || 'Hệ thống tòa nhà'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/15 p-1.5 text-white hover:bg-white/25"
            aria-label="Đóng hộp thoại xử lý"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-sm">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-sunken/70 p-3.5 sm:grid-cols-4">
            <div>
              <p className="text-[11px] text-muted">Trạng thái</p>
              <span className={`chip mt-1 ${statusInfo.cls}`}>{statusInfo.label}</span>
            </div>
            <div>
              <p className="text-[11px] text-muted">Chênh lệch tải</p>
              <p className="num mt-1 font-bold text-crit">
                {anomaly.delta_kwh != null ? `+${anomaly.delta_kwh} kWh` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-muted">Nhiệt độ</p>
              <p className="num mt-1 font-bold text-ink">
                {anomaly.outdoor_temp_c != null ? `${anomaly.outdoor_temp_c}°C` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-muted">Lãng phí ước tính</p>
              <p className="num mt-1 font-bold text-ink">
                {anomaly.estimated_waste_vnd != null ? `${Number(anomaly.estimated_waste_vnd).toLocaleString('vi-VN')} đ` : '—'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-crit/25 bg-crit-bg/50 px-4 py-3">
            <p className="text-xs font-semibold text-crit">Chẩn đoán hệ thống</p>
            <p className="mt-1 text-sm text-ink">{anomaly.description || anomaly.suggested_action || 'Phát hiện bất thường vượt ngưỡng an toàn.'}</p>
          </div>

          {canManage ? (
            <>
              <div>
                <p className="mb-2 text-xs font-semibold text-ink-2">Chọn nhanh phương án xử lý</p>
                <div className="flex flex-wrap gap-2">
                  {ACTION_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={isClosed}
                      onClick={() => setNote(preset.note)}
                      className="btn btn-quiet btn-sm text-left text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="field-label">Ghi chú phương án xử lý / thông báo</span>
                <textarea
                  rows={3}
                  disabled={isClosed}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Nhập phương án xử lý hiện trường hoặc lời nhắn gửi tới quản lý / chủ căn hộ..."
                  className="field resize-none disabled:cursor-not-allowed disabled:opacity-60"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-sunken/50 px-3.5 py-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  disabled={isClosed}
                  checked={notifyUsers}
                  onChange={(e) => setNotifyUsers(e.target.checked)}
                  className="h-4 w-4 accent-shell disabled:cursor-not-allowed"
                />
                <BellRing size={15} className="shrink-0 text-crit" aria-hidden="true" />
                <span>Gửi email &amp; cảnh báo tới Quản lý tòa nhà / Chủ căn hộ liên quan</span>
              </label>
            </>
          ) : (
            <p className="rounded-xl border border-line bg-sunken px-3.5 py-2.5 text-xs text-muted">
              Đăng nhập bằng tài khoản Quản trị viên, Quản lý hoặc Kỹ thuật viên để xác nhận xử lý và gửi thông báo.
            </p>
          )}

          {error && (
            <p role="alert" className="rounded-xl border border-crit/30 bg-crit-bg px-3.5 py-2.5 text-xs font-medium text-crit">
              {error}
            </p>
          )}
          {feedback && (
            <p role="status" className="rounded-xl border border-ok/30 bg-ok-bg px-3.5 py-2.5 text-xs font-medium text-ok">
              {feedback}
            </p>
          )}

          {canManage && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
              <button
                type="button"
                disabled={submitting || isClosed}
                onClick={handleNotifyNow}
                className="btn btn-quiet btn-sm border-crit/40 text-crit hover:bg-crit-bg disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send size={13} aria-hidden="true" />
                <span>Gửi cảnh báo ngay</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={submitting || isClosed}
                  onClick={() => handleStatusSubmit('IGNORED')}
                  className="btn btn-quiet btn-sm disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Bỏ qua
                </button>
                <button
                  type="button"
                  disabled={submitting || !canAcknowledge}
                  onClick={() => handleStatusSubmit('ACKNOWLEDGED')}
                  className={`btn btn-sm ${
                    isAcknowledged || isClosed
                      ? 'cursor-not-allowed border border-warn/40 bg-warn-bg/70 text-warn opacity-65'
                      : 'bg-warn-fill text-ink hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50'
                  }`}
                >
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span>{isAcknowledged ? 'Đã ghi nhận đang xử lý' : 'Ghi nhận đang xử lý'}</span>
                </button>
                <button
                  type="button"
                  disabled={submitting || isClosed}
                  onClick={() => handleStatusSubmit('RESOLVED')}
                  className="btn btn-sm bg-ok text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>Đã khắc phục (Tắt báo động)</span>
                </button>
              </div>
            </div>
          )}

          {history.length > 0 && (
            <div className="border-t border-line pt-3">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
                <Clock size={12} aria-hidden="true" />
                <span>Nhật ký xử lý &amp; thông báo ({history.length})</span>
              </p>
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1 text-xs">
                {[...history].reverse().map((item, idx) => (
                  <div key={idx} className="rounded-lg border border-line bg-sunken/50 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {item.type === 'notification' ? '🔔 Phát cảnh báo' : `${item.previous_status || ''} → ${item.status}`}
                      </span>
                      <span className="num text-[11px] text-muted">
                        {item.updated_at ? new Date(item.updated_at).toLocaleString('vi-VN') : ''}
                      </span>
                    </div>
                    {item.note && <p className="mt-1 text-ink-2">{item.note}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
