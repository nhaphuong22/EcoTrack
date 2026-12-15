import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  API_BASE_URL: 'http://localhost:5000',
  fetchMetrics: vi.fn(),
  fetchTimeSeries: vi.fn(),
  fetchAnomalies: vi.fn(),
  fetchForecast: vi.fn(),
  fetchZones: vi.fn(),
  fetchSystemHealth: vi.fn(),
  sendCopilotMessage: vi.fn(),
  fetchMLOpsStatus: vi.fn(),
  triggerMLOpsRetrain: vi.fn(),
  fetchWhatIf: vi.fn(),
  updateAnomalyStatus: vi.fn(),
  notifyAnomaly: vi.fn(),
}));

// Mock recharts ResponsiveContainer to avoid jsdom layout warning
vi.mock('recharts', async () => {
  const original = await vi.importActual('recharts');
  return {
    ...original,
    ResponsiveContainer: ({ children }) => <div data-testid="recharts-container">{children}</div>,
  };
});

describe('App - Story 1.7 Copilot & Anomaly Context Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchMetrics.mockResolvedValue({
      total_consumption_kwh: 12500,
      peak_demand_kw: 450,
      estimated_cost_vnd: 38750000,
      active_anomalies_count: 2,
    });
    api.fetchTimeSeries.mockResolvedValue({ data: [] });
    api.fetchForecast.mockResolvedValue({ predictions: [] });
    api.fetchZones.mockResolvedValue({
      building_id: 'office_tower_01',
      total: 1,
      zones: [
        {
          id: 'z1',
      building_id: 'office_tower_01',
          name: 'Phòng 101',
          floor: 1,
          latest_reading: {
            outdoor_temperature_c: 24.5,
            meter_reading_kwh: 45.2,
            relative_humidity_pct: 60,
          },
        },
      ],
    });
    api.fetchSystemHealth.mockResolvedValue({
      status: 'healthy',
      services: { database: 'connected', ai_service: 'connected' },
      models: { forecast: 'loaded', anomaly: 'loaded' },
      copilot_engine: 'google_genai',
    });
    api.sendCopilotMessage.mockResolvedValue({
      reply: 'Chẩn đoán: Tải tăng đột biến tại tầng 3.',
      tools_used: [],
    });
  });

  it('AC1: clicking "Copilot" on an anomaly row sends prepared diagnostic prompt as first message and opens the drawer', async () => {
    api.fetchAnomalies.mockResolvedValue([
      {
        id: 'ANOM-101',
        timestamp: '2026-10-09T08:00:00Z',
        severity: 'Critical',
        subsystem: 'HVAC Chiller',
        delta_kwh: 55.4,
        anomaly_score: 0.92,
        estimated_waste_vnd: 171740,
        estimated_waste_usd: 7.15,
      },
    ]);

    render(<App />);

    // Wait for anomaly button to appear
    await waitFor(() => {
      expect(document.getElementById('ask-copilot-ANOM-101')).toBeInTheDocument();
    });

    // Drawer is closed initially
    expect(document.querySelector('.bg-black\\/40')).not.toBeInTheDocument();
    expect(document.querySelector('aside')).toHaveClass('translate-x-full');
    expect(document.querySelector('aside')).not.toHaveClass('translate-x-0');

    const askBtn = document.getElementById('ask-copilot-ANOM-101');
    fireEvent.click(askBtn);

    // Prompt sent
    await waitFor(() => {
      expect(api.sendCopilotMessage).toHaveBeenCalledTimes(1);
    });

    const [sentPrompt, buildingId] = api.sendCopilotMessage.mock.calls[0];
    expect(sentPrompt).toContain('ANOM-101');
    expect(sentPrompt).toContain('2026-10-09T08:00');
    expect(sentPrompt).toContain('+55.4 kWh');
    expect(sentPrompt).toContain('0.92');
    expect(buildingId).toBe('office_tower_01');

    // Drawer is opened (open-state-gated backdrop rendered and aside translated into view)
    expect(document.querySelector('.bg-black\\/40')).toBeInTheDocument();
    expect(document.querySelector('aside')).toHaveClass('translate-x-0');
    expect(document.querySelector('aside')).not.toHaveClass('translate-x-full');
    expect(screen.getByText(new RegExp('Phân tích sự cố ANOM-101', 'i'))).toBeInTheDocument();
  });

  it('AC2: clicking "Copilot" on a second anomaly appends to the same conversation without losing earlier messages', async () => {
    api.fetchAnomalies.mockResolvedValue([
      {
        id: 'ANOM-101',
        timestamp: '2026-10-09T08:00:00Z',
        severity: 'Critical',
        subsystem: 'HVAC Chiller',
        delta_kwh: 55.4,
        anomaly_score: 0.92,
        estimated_waste_vnd: 171740,
        estimated_waste_usd: 7.15,
      },
      {
        id: 'ANOM-102',
        timestamp: '2026-10-09T09:00:00Z',
        severity: 'Medium',
        subsystem: 'Lighting',
        delta_kwh: 18.2,
        anomaly_score: 0.65,
        estimated_waste_vnd: 56420,
        estimated_waste_usd: 2.35,
      },
    ]);

    render(<App />);

    // 1st click
    await waitFor(() => {
      expect(document.getElementById('ask-copilot-ANOM-101')).toBeInTheDocument();
    });
    fireEvent.click(document.getElementById('ask-copilot-ANOM-101'));

    await waitFor(() => {
      expect(api.sendCopilotMessage).toHaveBeenCalledTimes(1);
    });
    // Wait for 1st reply
    await screen.findByText('Chẩn đoán: Tải tăng đột biến tại tầng 3.');

    // 2nd click on different anomaly
    const btn2 = document.getElementById('ask-copilot-ANOM-102');
    expect(btn2).toBeInTheDocument();
    fireEvent.click(btn2);

    await waitFor(() => {
      expect(api.sendCopilotMessage).toHaveBeenCalledTimes(2);
    });

    const [secondPrompt] = api.sendCopilotMessage.mock.calls[1];
    expect(secondPrompt).toContain('ANOM-102');

    // Verify both user prompts are present in the conversation
    expect(screen.getByText(new RegExp('Phân tích sự cố ANOM-101', 'i'))).toBeInTheDocument();
    expect(screen.getByText(new RegExp('Phân tích sự cố ANOM-102', 'i'))).toBeInTheDocument();
  });

  it('AC3: dashboard error banner names configured VITE_API_URL instead of hardcoded :8000', async () => {
    api.fetchMetrics.mockRejectedValue(new Error('Connection refused'));
    api.fetchTimeSeries.mockResolvedValue({ data: [] });
    api.fetchAnomalies.mockResolvedValue([]);

    render(<App />);

    const banner = await screen.findByText(/Không thể tải dữ liệu từ máy chủ/i);
    expect(banner).toBeInTheDocument();

    // Must name configured URL (http://localhost:5000), NOT :8000
    expect(screen.getByText('http://localhost:5000')).toBeInTheDocument();
    expect(screen.queryByText('http://localhost:8000')).not.toBeInTheDocument();
  });

  it('floating Copilot button opens drawer without auto-sending any message', async () => {
    api.fetchAnomalies.mockResolvedValue([]);

    render(<App />);

    await waitFor(() => {
      expect(document.getElementById('floating-copilot-btn')).toBeInTheDocument();
    });

    // Drawer is closed initially
    expect(document.querySelector('.bg-black\\/40')).not.toBeInTheDocument();
    expect(document.querySelector('aside')).toHaveClass('translate-x-full');
    expect(document.querySelector('aside')).not.toHaveClass('translate-x-0');

    const floatingBtn = document.getElementById('floating-copilot-btn');
    fireEvent.click(floatingBtn);

    // Drawer opens (backdrop rendered, translate-x-0 applied)
    expect(document.querySelector('.bg-black\\/40')).toBeInTheDocument();
    expect(document.querySelector('aside')).toHaveClass('translate-x-0');
    expect(document.querySelector('aside')).not.toHaveClass('translate-x-full');
    // No message was sent
    expect(api.sendCopilotMessage).not.toHaveBeenCalled();
    // Welcome message is visible
    expect(screen.getByText(/trợ lý năng lượng thông minh/i)).toBeInTheDocument();
  });

  it('manual input in drawer sends to shared conversation', async () => {
    api.fetchAnomalies.mockResolvedValue([]);

    render(<App />);

    await waitFor(() => {
      expect(document.getElementById('floating-copilot-btn')).toBeInTheDocument();
    });
    fireEvent.click(document.getElementById('floating-copilot-btn'));

    const input = document.getElementById('copilot-input');
    fireEvent.change(input, { target: { value: 'Tại sao phụ tải tăng cao?' } });
    fireEvent.click(document.getElementById('copilot-send-btn'));

    await waitFor(() => {
      expect(api.sendCopilotMessage).toHaveBeenCalledWith(
        'Tại sao phụ tải tăng cao?',
        'office_tower_01',
        [],
        undefined
      );
    });
    expect(screen.getByText('Tại sao phụ tải tăng cao?')).toBeInTheDocument();
  });

  it('clear history resets conversation to welcome message', async () => {
    api.fetchAnomalies.mockResolvedValue([]);

    render(<App />);

    await waitFor(() => {
      expect(document.getElementById('floating-copilot-btn')).toBeInTheDocument();
    });
    fireEvent.click(document.getElementById('floating-copilot-btn'));

    const clearBtn = document.getElementById('copilot-clear-btn');
    fireEvent.click(clearBtn);

    expect(screen.getByText(/Đã xóa lịch sử hội thoại/i)).toBeInTheDocument();
  });

  it('handles Copilot API error and displays error message in drawer', async () => {
    api.sendCopilotMessage.mockRejectedValue(new Error('Gateway timeout'));
    api.fetchAnomalies.mockResolvedValue([]);

    render(<App />);

    await waitFor(() => {
      expect(document.getElementById('floating-copilot-btn')).toBeInTheDocument();
    });
    fireEvent.click(document.getElementById('floating-copilot-btn'));

    const input = document.getElementById('copilot-input');
    fireEvent.change(input, { target: { value: 'Kiểm tra hệ thống' } });
    fireEvent.click(document.getElementById('copilot-send-btn'));

    await waitFor(() => {
      expect(screen.getByText(/Không thể kết nối đến Copilot. Vui lòng thử lại./i)).toBeInTheDocument();
    });
    // Sent message is still preserved in history
    expect(screen.getByText('Kiểm tra hệ thống')).toBeInTheDocument();
  });

  it('tab navigation switches to FloorPlan view and triggers Copilot for zone', async () => {
    api.fetchAnomalies.mockResolvedValue([]);

    render(<App />);

    // Click tab "Sơ đồ Mặt bằng 2D"
    const floorplanTab = document.getElementById('tab-floorplan');
    expect(floorplanTab).toBeInTheDocument();
    fireEvent.click(floorplanTab);

    // FloorPlan renders
    await waitFor(() => {
      expect(screen.getByText('Sơ đồ Mặt bằng Thời gian thực')).toBeInTheDocument();
      expect(screen.getByText('Phòng 101')).toBeInTheDocument();
    });

    // Switch away and back to FloorPlan: must keep preloaded zones without refetching or showing loading overlay
    fireEvent.click(document.getElementById('tab-dashboard'));
    fireEvent.click(floorplanTab);
    expect(screen.getByText('Phòng 101')).toBeInTheDocument();
    expect(screen.queryByText('Đang tải sơ đồ mặt bằng...')).not.toBeInTheDocument();
    expect(api.fetchZones).toHaveBeenCalledTimes(1);

    // Click on zone 101 to open modal
    const roomElements = screen.getAllByRole('button');
    const z1Room = roomElements.find((el) => el.getAttribute('aria-label')?.includes('Phòng 101'));
    expect(z1Room).toBeDefined();
    fireEvent.click(z1Room);

    // Click Ask Copilot
    const askCopilotBtn = document.getElementById('zone-ask-copilot-btn');
    expect(askCopilotBtn).toBeInTheDocument();
    fireEvent.click(askCopilotBtn);

    // Copilot message sent with zone context
    await waitFor(() => {
      expect(api.sendCopilotMessage).toHaveBeenCalledWith(
        expect.stringContaining('Phòng 101'),
        'office_tower_01',
        [],
        undefined
      );
    });

    // Drawer opens
    expect(document.querySelector('.bg-black\\/40')).toBeInTheDocument();
    expect(document.querySelector('aside')).toHaveClass('translate-x-0');
  });
});

describe('App - Story 4.12 MLOps tab gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchMetrics.mockResolvedValue({ total_consumption_kwh: 1, avg_consumption_kwh: 1, peak_consumption_kwh: 1, estimated_cost_usd: 1, estimated_cost_vnd: 1 });
    api.fetchTimeSeries.mockResolvedValue({ data: [] });
    api.fetchForecast.mockResolvedValue({ predictions: [] });
    api.fetchAnomalies.mockResolvedValue([]);
    api.fetchZones.mockResolvedValue({ zones: [] });
    api.fetchSystemHealth.mockResolvedValue({ services: {}, models: {} });
  });

  const staff = (building_id, role) => ({ role, staff: [{ building_id, role }] });

  it.each([
    ['ADMIN', { role: 'ADMIN', staff: [] }, true],
    ['MANAGER of the dashboard building', staff('office_tower_01', 'MANAGER'), true],
    ['MANAGER of another building', staff('other_building', 'MANAGER'), false],
    ['TECHNICIAN', staff('office_tower_01', 'TECHNICIAN'), false],
    ['no user', null, false],
  ])('MLOps tab for %s', async (_label, user, visible) => {
    render(<App user={user} />);
    await waitFor(() => expect(document.getElementById('tab-floorplan')).toBeInTheDocument());
    expect(Boolean(document.getElementById('tab-mlops'))).toBe(visible);
  });

  it.each([
    ['ADMIN', { role: 'ADMIN', staff: [] }, true],
    ['MANAGER of the dashboard building', staff('office_tower_01', 'MANAGER'), false],
  ])('opening the MLOps tab as %s shows the panel; Retrain visible: %s', async (_label, user, retrain) => {
    api.fetchMLOpsStatus.mockResolvedValue({
      champion: { status: 'resolved', version: '1', metrics: null },
      drift: null, anomaly_quality: null, retrain_history: [], benchmark: null, errors: {},
    });
    render(<App user={user} />);
    fireEvent.click(await screen.findByRole('tab', { name: /AI & Mô hình/ }));
    expect(await screen.findByRole('heading', { name: 'Giám sát mô hình (MLOps)' })).toBeInTheDocument();
    expect(Boolean(screen.queryByRole('button', { name: 'Retrain' }))).toBe(retrain);
  });

  it('switches time range pills and avoids IT jargon on the main dashboard', async () => {
    api.fetchAnomalies.mockResolvedValue([]);
    render(<App />);

    await waitFor(() => {
      expect(api.fetchTimeSeries).toHaveBeenCalledWith(168);
    });

    expect(screen.getByText('Phụ tải điện: Thực tế & Dự báo')).toBeInTheDocument();
    expect(screen.getByText('Tình trạng vận hành')).toBeInTheDocument();
    expect(screen.queryByText(/XGBoost|Isolation Forest|PostgreSQL|FastAPI|LLM Copilot/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '24 giờ' }));
    await waitFor(() => {
      expect(api.fetchTimeSeries).toHaveBeenCalledWith(24);
    });

    fireEvent.click(screen.getByRole('button', { name: '30 ngày' }));
    await waitFor(() => {
      expect(api.fetchTimeSeries).toHaveBeenCalledWith(720);
    });
  });

  it('renders a single unified header and sidebar account controls when operator props are passed', async () => {
    api.fetchAnomalies.mockResolvedValue([]);
    const onBackToPortal = vi.fn();
    const onLogout = vi.fn();

    render(
      <App
        user={{ name: 'Minh Anh', role: 'ADMIN', staff: [] }}
        onBackToPortal={onBackToPortal}
        onLogout={onLogout}
      />
    );

    await waitFor(() => {
      expect(screen.getAllByRole('banner')).toHaveLength(1);
    });

    expect(screen.getByText('Minh Anh')).toBeInTheDocument();
    expect(screen.getByText('Quản trị viên')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Về cổng cư dân' }));
    expect(onBackToPortal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('What-if tab renders the simulator panel', async () => {
    api.fetchWhatIf.mockResolvedValue({
      baseline: { kwh: 0, vnd: 0, co2_kg: 0 },
      savings: { low: { kwh: 0, vnd: 0, co2_kg: 0 }, high: { kwh: 0, vnd: 0, co2_kg: 0 } },
      hours: [], notes: [], assumptions: [],
    });
    render(<App />);
    fireEvent.click(document.getElementById('tab-whatif'));
    expect(await screen.findByRole('heading', { name: 'Mô phỏng tiết kiệm HVAC' })).toBeInTheDocument();
    await waitFor(() => expect(api.fetchWhatIf).toHaveBeenCalled());
  });

  it('shows persistent urgent red banner for OPEN anomalies and clears it when admin resolves the incident', async () => {
    api.fetchAnomalies.mockResolvedValue([
      {
        id: 'ANOM-LIVE-999',
        timestamp: '2026-12-15T15:00:00Z',
        severity: 'Critical',
        status: 'OPEN',
        subsystem: 'Khu vực z3 (Live)',
        zone_id: 'z3',
        delta_kwh: 60.5,
        outdoor_temp_c: 50.0,
        estimated_waste_vnd: 187550,
        description: 'Nghi ngờ chập điện / nguy cơ cháy tại Khu vực z3',
        status_history: [],
      },
    ]);
    api.updateAnomalyStatus.mockResolvedValue({
      id: 'ANOM-LIVE-999',
      previous_status: 'OPEN',
      current_status: 'RESOLVED',
      status_history: [{ previous_status: 'OPEN', status: 'RESOLVED', note: 'Đã xử lý' }],
      notifications: { message: 'Đã gửi thông báo tới 1 người liên quan.' },
    });

    render(<App user={{ name: 'Admin', role: 'ADMIN', staff: [] }} />);

    const banner = await screen.findByTestId('urgent-anomaly-banner');
    expect(banner).toHaveTextContent('CẢNH BÁO KHẨN');
    expect(banner).toHaveTextContent('Khu vực z3');

    fireEvent.click(screen.getByRole('button', { name: /Xử lý ngay/i }));
    expect(await screen.findByRole('heading', { name: 'Khu vực z3 (Live)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Ngắt CB khẩn cấp/i }));
    fireEvent.click(screen.getByRole('button', { name: /Đã khắc phục/i }));

    await waitFor(() => {
      expect(api.updateAnomalyStatus).toHaveBeenCalledWith('ANOM-LIVE-999', expect.objectContaining({
        status: 'RESOLVED',
        notify: true,
      }));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('urgent-anomaly-banner')).not.toBeInTheDocument();
    });
  });
});
