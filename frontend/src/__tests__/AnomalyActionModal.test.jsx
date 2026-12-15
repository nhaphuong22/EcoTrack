import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AnomalyActionModal from '../components/dashboard/AnomalyActionModal';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  updateAnomalyStatus: vi.fn(),
  notifyAnomaly: vi.fn(),
}));

describe('AnomalyActionModal status locking', () => {
  const baseAnomaly = {
    id: 'ANOM-LIVE-555',
    subsystem: 'Khu vực z3 (Live)',
    severity: 'Critical',
    status: 'OPEN',
    delta_kwh: 24.5,
    outdoor_temp_c: 48,
    estimated_waste_vnd: 76000,
    description: 'Nghi ngờ chập điện / nguy cơ cháy tại Khu vực z3',
    status_history: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('locks "Ghi nhận đang xử lý" after acknowledging once even on repeated clicks', async () => {
    api.updateAnomalyStatus.mockResolvedValue({
      id: 'ANOM-LIVE-555',
      previous_status: 'OPEN',
      current_status: 'ACKNOWLEDGED',
      status_history: [{ previous_status: 'OPEN', status: 'ACKNOWLEDGED', note: 'Đang kiểm tra' }],
      notifications: { message: 'Đã gửi thông báo tới 1 người liên quan.' },
    });

    const onUpdated = vi.fn();
    render(<AnomalyActionModal anomaly={baseAnomaly} isOpen onClose={vi.fn()} onUpdated={onUpdated} />);

    const ackBtn = screen.getByRole('button', { name: 'Ghi nhận đang xử lý' });
    fireEvent.click(ackBtn);

    await waitFor(() => {
      expect(api.updateAnomalyStatus).toHaveBeenCalledTimes(1);
    });

    const lockedBtn = await screen.findByRole('button', { name: 'Đã ghi nhận đang xử lý' });
    expect(lockedBtn).toBeDisabled();

    // Clicking multiple extra times must not send extra PATCH requests
    fireEvent.click(lockedBtn);
    fireEvent.click(lockedBtn);
    fireEvent.click(lockedBtn);
    expect(api.updateAnomalyStatus).toHaveBeenCalledTimes(1);

    // Resolve button remains available until closed
    expect(screen.getByRole('button', { name: /Đã khắc phục/i })).toBeEnabled();
  });

  it('disables all status action buttons when the incident is already ACKNOWLEDGED on open', () => {
    render(
      <AnomalyActionModal
        anomaly={{ ...baseAnomaly, status: 'ACKNOWLEDGED' }}
        isOpen
        onClose={vi.fn()}
        onUpdated={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Đã ghi nhận đang xử lý' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Đã khắc phục/i })).toBeEnabled();
  });

  it('locks all action buttons when the incident is RESOLVED', () => {
    render(
      <AnomalyActionModal
        anomaly={{ ...baseAnomaly, status: 'RESOLVED' }}
        isOpen
        onClose={vi.fn()}
        onUpdated={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /Gửi cảnh báo ngay/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Bỏ qua' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Ghi nhận đang xử lý' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Đã khắc phục/i })).toBeDisabled();
  });
});
