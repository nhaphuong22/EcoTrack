import {
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import { format, parseISO } from 'date-fns';

const AnomalyDot = ({ cx, cy, payload }) => {
  if (!payload?.is_anomaly || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;

  return (
    <g className="anomaly-marker" aria-label={`Sự cố điện lúc ${payload.label}`}>
      <circle className="anomaly-marker__halo" cx={cx} cy={cy} r={9} fill="#fb7185" />
      <circle cx={cx} cy={cy} r={5} fill="#ef4444" stroke="#fecdd3" strokeWidth={2} />
    </g>
  );
};

const RANGE_LABELS = {
  24: '24 giờ gần nhất',
  168: '7 ngày gần nhất',
  720: '30 ngày gần nhất',
};

const hourBucket = (ts) => {
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? Math.floor(ms / 3600000) : null;
};

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  const actual = payload.find((p) => p.dataKey === 'meter_reading_kwh');
  const predicted = payload.find((p) => p.dataKey === 'predicted_kwh');
  const isAnomaly = row?.is_anomaly;
  const unitLabel = row?.is_live ? 'kWh/h' : 'kWh';

  return (
    <div className="rounded-xl border border-line-strong bg-white p-3 text-xs shadow-[0_8px_24px_-8px_rgba(14,30,29,0.22)]">
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="num font-semibold text-ink">{label}</p>
        {row?.is_live && (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
            Trực tiếp
          </span>
        )}
      </div>
      {actual && (
        <p className="flex items-center justify-between gap-6 text-ink">
          <span className="text-muted">Thực tế</span>
          <span className="num font-semibold">{actual.value?.toFixed(1)} {unitLabel}</span>
          {isAnomaly && <span className="chip chip-crit">Bất thường</span>}
        </p>
      )}
      {predicted && (
        <p className="mt-1 flex items-center justify-between gap-6 text-signal">
          <span className="text-muted">Dự báo</span>
          <span className="num font-semibold">{predicted.value?.toFixed(1)} kWh</span>
        </p>
      )}
      {actual && predicted && (
        <p className="num mt-2 border-t border-line pt-2 text-muted">
          Chênh lệch toàn tòa nhà: {(actual.value - predicted.value).toFixed(1)} kWh
        </p>
      )}
      {row?.active_anomaly && (
        <div className="mt-1.5 rounded-lg bg-crit-bg/70 px-2 py-1.5 text-[11px] font-medium text-crit">
          <p>{row.active_anomaly.subsystem || 'Sự cố cục bộ'}</p>
          {(Number.isFinite(row.active_anomaly.delta_kwh) || Number.isFinite(row.active_anomaly.outdoor_temp_c)) && (
            <p className="num mt-0.5 font-normal text-ink-2">
              Tại công tơ vùng:{' '}
              {Number.isFinite(row.active_anomaly.delta_kwh) ? `+${row.active_anomaly.delta_kwh} kWh/h` : ''}
              {Number.isFinite(row.active_anomaly.delta_kwh) && Number.isFinite(row.active_anomaly.outdoor_temp_c) ? ' · ' : ''}
              {Number.isFinite(row.active_anomaly.outdoor_temp_c) ? `${row.active_anomaly.outdoor_temp_c}°C` : ''}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default function ForecastChart({
  timeSeries,
  livePoint = null,
  forecast = [],
  anomalies = [],
  windowHours = 72,
  loading,
}) {
  if (loading) {
    return (
      <div className="panel flex h-[380px] items-center justify-center" aria-busy="true">
        <div className="h-7 w-7 animate-spin rounded-full border-[3px] border-line border-t-shell" />
      </div>
    );
  }

  const displayedSeries = timeSeries.slice(-windowHours);
  const lastCompletedHour = displayedSeries.length
    ? hourBucket(displayedSeries[displayedSeries.length - 1]?.timestamp)
    : null;
  const liveHour = livePoint ? hourBucket(livePoint.timestamp) : null;
  const includeLivePoint = Boolean(
    livePoint && (lastCompletedHour === null || (liveHour !== null && liveHour > lastCompletedHour))
  );

  const forecastByHour = new Map();
  for (const pt of forecast) {
    const bucket = hourBucket(pt?.timestamp);
    if (bucket !== null && !forecastByHour.has(bucket)) forecastByHour.set(bucket, pt);
  }

  const activeAnomalyByHour = new Map();
  for (const anom of anomalies || []) {
    const status = String(anom?.status || 'OPEN').toUpperCase();
    if (status === 'RESOLVED' || status === 'IGNORED') continue;
    const bucket = hourBucket(anom?.timestamp);
    if (bucket !== null && !activeAnomalyByHour.has(bucket)) {
      activeAnomalyByHour.set(bucket, anom);
    }
  }

  const observedPoints = includeLivePoint
    ? [
        ...displayedSeries,
        {
          ...(liveHour !== null ? forecastByHour.get(liveHour) : null),
          ...livePoint,
          is_live: true,
        },
      ]
    : displayedSeries;

  const cutoffHour = includeLivePoint ? liveHour : lastCompletedHour;
  const futureForecast = forecast.filter((point) => {
    const bucket = hourBucket(point?.timestamp);
    return cutoffHour === null || bucket === null || bucket > cutoffHour;
  });

  // Show the observed window (plus live current hour) followed by future-only predictions.
  const chartData = [
    ...observedPoints,
    ...futureForecast.map((point) => ({
      ...point,
      meter_reading_kwh: null,
      is_anomaly: false,
    })),
  ].map((d) => {
    const isForecastOnly = d.meter_reading_kwh == null;
    const bucket = !isForecastOnly ? hourBucket(d.timestamp) : null;
    const activeAnomaly = bucket !== null ? activeAnomalyByHour.get(bucket) || null : null;

    return {
      ...d,
      is_anomaly: !isForecastOnly && (Boolean(d.is_anomaly) || Boolean(activeAnomaly)),
      active_anomaly: activeAnomaly,
      // A two-value Area is a true band between the API-provided bounds.
      confidence_interval_95:
        Number.isFinite(d.lower_bound_95) && Number.isFinite(d.upper_bound_95)
          ? [d.lower_bound_95, d.upper_bound_95]
          : null,
      label: (() => {
        try {
          return format(parseISO(d.timestamp), 'dd/MM HH:mm');
        } catch {
          return d.timestamp?.slice(5, 16) || '';
        }
      })(),
    };
  });

  const tickInterval = Math.max(1, Math.floor(chartData.length / 7) - 1);
  const rangeSummary = RANGE_LABELS[windowHours] || `${windowHours} giờ gần nhất`;

  return (
    <section className="panel" aria-label="Biểu đồ phụ tải">
      <div className="panel-head">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="panel-title">Phụ tải điện: Thực tế &amp; Dự báo</h3>
            {includeLivePoint && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                Cập nhật trực tiếp
              </span>
            )}
          </div>
          <p className="meta mt-0.5">{rangeSummary} · Dự báo 24 giờ tới · Biên độ tin cậy 95%</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-ink-2">
          <span className="flex items-center gap-2">
            <span className="inline-block h-0.5 w-5 bg-shell" />
            Thực tế
          </span>
          <span className="flex items-center gap-2">
            <span className="inline-block w-5 border-t-2 border-dashed border-signal" />
            Dự báo
          </span>
          <span className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-3.5 rounded-sm bg-signal/20" />
            Vùng tin cậy 95%
          </span>
          <span className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-crit" />
            Bất thường
          </span>
        </div>
      </div>

      <div className="px-2 pb-4 pt-5 sm:px-5">
        <ResponsiveContainer width="100%" height={310}>
          <ComposedChart data={chartData} margin={{ top: 18, right: 16, bottom: 0, left: 4 }}>
            <defs>
              <linearGradient id="confGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1f55cc" stopOpacity={0.16} />
                <stop offset="100%" stopColor="#1f55cc" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#dde6e3" strokeDasharray="2 4" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: '#52635d', fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: '#bcc9c4' }}
              interval={tickInterval}
            />
            <YAxis
              tick={{ fill: '#52635d', fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              unit=" kWh"
              width={68}
            />
            <Tooltip content={<CustomTooltip />} />
            {futureForecast.length > 0 && observedPoints.length > 0 && (
              <ReferenceLine
                x={chartData[observedPoints.length - 1]?.label}
                stroke="#0e1e1d"
                strokeDasharray="3 3"
                label={{ value: 'Hiện tại', fill: '#0e1e1d', fontSize: 11, position: 'insideTopLeft' }}
              />
            )}

            {/* 95% confidence band */}
            <Area
              dataKey="confidence_interval_95"
              type="monotone"
              stroke="none"
              fill="url(#confGrad)"
              legendType="none"
              name="Khoảng tin cậy 95%"
              connectNulls
              isAnimationActive={false}
            />

            {/* Predicted baseline */}
            <Line
              dataKey="predicted_kwh"
              stroke="#1f55cc"
              strokeWidth={1.75}
              strokeDasharray="5 3"
              dot={false}
              name="Dự báo"
              activeDot={{ r: 4, fill: '#1f55cc' }}
              isAnimationActive={false}
            />

            {/* Actual metered load */}
            <Line
              dataKey="meter_reading_kwh"
              stroke="#0c3a3e"
              strokeWidth={2.25}
              dot={<AnomalyDot />}
              name="Thực tế"
              activeDot={{ r: 5, fill: '#0c3a3e' }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
