import { cloneElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ForecastChart from '../components/dashboard/ForecastChart';

vi.mock('recharts', async () => {
  const original = await vi.importActual('recharts');
  return {
    ...original,
    ResponsiveContainer: ({ children }) => (
      <div data-testid="recharts-box">
        {cloneElement(children, { width: 800, height: 310 })}
      </div>
    ),
  };
});

describe('ForecastChart live stream & active anomalies', () => {
  const baseSeries = [
    {
      timestamp: '2026-12-15T13:00:00.000Z',
      meter_reading_kwh: 115,
      predicted_kwh: 140,
      lower_bound_95: 90,
      upper_bound_95: 190,
      is_anomaly: false,
    },
    {
      timestamp: '2026-12-15T14:00:00.000Z',
      meter_reading_kwh: 116,
      predicted_kwh: 145,
      lower_bound_95: 95,
      upper_bound_95: 195,
      is_anomaly: false,
    },
  ];

  const baseForecast = [
    {
      timestamp: '2026-12-15T15:00:00.000Z',
      predicted_kwh: 142,
      lower_bound_95: 92,
      upper_bound_95: 192,
    },
    {
      timestamp: '2026-12-15T16:00:00.000Z',
      predicted_kwh: 160,
      lower_bound_95: 110,
      upper_bound_95: 210,
    },
  ];

  const livePoint = {
    timestamp: '2026-12-15T15:35:00.000Z',
    meter_reading_kwh: 285,
    is_live: true,
  };

  it('shows live badge and plots red anomaly marker on the live current hour for OPEN anomalies', () => {
    render(
      <ForecastChart
        timeSeries={baseSeries}
        livePoint={livePoint}
        forecast={baseForecast}
        anomalies={[
          {
            id: 'ANOM-LIVE-FIRE',
            timestamp: '2026-12-15T15:35:00.000Z',
            status: 'OPEN',
            severity: 'Critical',
          },
        ]}
        windowHours={168}
      />
    );

    expect(screen.getByText('Cập nhật trực tiếp')).toBeInTheDocument();
    expect(document.querySelector('.anomaly-marker')).toBeInTheDocument();
  });

  it('clears the active live anomaly marker once the live incident is resolved', () => {
    render(
      <ForecastChart
        timeSeries={baseSeries}
        livePoint={{ ...livePoint, meter_reading_kwh: 144 }}
        forecast={baseForecast}
        anomalies={[
          {
            id: 'ANOM-LIVE-FIRE',
            timestamp: '2026-12-15T15:35:00.000Z',
            status: 'RESOLVED',
            severity: 'Critical',
          },
        ]}
        windowHours={168}
      />
    );

    expect(screen.getByText('Cập nhật trực tiếp')).toBeInTheDocument();
    expect(document.querySelector('.anomaly-marker')).not.toBeInTheDocument();
  });
});
