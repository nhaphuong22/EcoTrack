import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { API_BASE_URL, fetchMetrics, fetchTimeSeries, fetchAnomalies, fetchForecast } from '../services/api';
import { getZoneHourlyKwh } from '../lib/zoneReading';

export function useEnergyData(timeSeriesLimit = 168) {
  const [metrics, setMetrics]       = useState(null);
  const [timeSeries, setTimeSeries] = useState([]);
  const [livePoint, setLivePoint]   = useState(null);
  const [anomalies, setAnomalies]   = useState([]);
  const [forecast, setForecast] = useState([]);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const retryTimer = useRef(null);
  const requestVersion = useRef(0);
  const lastLiveHourRef = useRef(null);

  const load = useCallback(async (attempt = 0) => {
    clearTimeout(retryTimer.current);
    const version = ++requestVersion.current;
    setLoading(true);
    setError(null);
    try {
      // Apply each response as soon as it arrives so fast sections render without waiting for the slowest one.
      const apply = (request, setter) => request.then((data) => { if (version === requestVersion.current) setter(data); });
      await Promise.all([
        apply(fetchMetrics(), setMetrics),
        apply(fetchTimeSeries(timeSeriesLimit), (ts) => {
          setTimeSeries(ts.data || []);
          setLivePoint(ts.live_point ?? null);
          const liveMs = ts.live_point?.timestamp ? Date.parse(ts.live_point.timestamp) : NaN;
          if (Number.isFinite(liveMs)) {
            lastLiveHourRef.current = Math.floor(liveMs / 3600000);
          }
        }),
        apply(fetchAnomalies(), (an) => setAnomalies(Array.isArray(an) ? an : [])),
        apply(fetchForecast(), (fc) => setForecast(fc.forecast || [])),
      ]);
      if (version !== requestVersion.current) return;
      setLastUpdated(new Date());
    } catch (err) {
      if (version !== requestVersion.current) return;
      setError(err?.message || 'Failed to fetch energy data');
      const status = err?.response?.status;
      if (attempt < 30 && (!status || [502, 503, 504].includes(status))) {
        retryTimer.current = setTimeout(() => load(attempt + 1), 2000);
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [timeSeriesLimit]);

  useEffect(() => {
    load();
    let eventSource;
    if (typeof EventSource !== 'undefined' && API_BASE_URL) {
      eventSource = new EventSource(
        `${API_BASE_URL}/api/v1/stream/readings?building_id=office_tower_01`,
        { withCredentials: true }
      );
      eventSource.addEventListener('reading', (event) => {
        try {
          const incoming = JSON.parse(event.data);
          if (incoming?.building_id !== 'office_tower_01' || incoming?.zone_id != null) return;
          const hourlyKwh = getZoneHourlyKwh(incoming);
          const tsMs = Date.parse(incoming?.timestamp);
          if (!Number.isFinite(hourlyKwh) || !Number.isFinite(tsMs)) return;

          const hourBucket = Math.floor(tsMs / 3600000);
          const prevHour = lastLiveHourRef.current;
          lastLiveHourRef.current = hourBucket;

          setLivePoint({
            timestamp: incoming.timestamp,
            meter_reading_kwh: Number(hourlyKwh.toFixed(2)),
            outdoor_temperature_c: incoming.outdoor_temperature_c ?? null,
            is_live: true,
          });
          setLastUpdated(new Date());

          if (prevHour !== null && hourBucket > prevHour) {
            load();
          }
        } catch {
          // Ignore malformed SSE reading payload
        }
      });
      eventSource.addEventListener('anomaly', (event) => {
        try {
          const incoming = JSON.parse(event.data);
          if (!incoming?.id) return;
          setAnomalies((prev) => {
            const exists = prev.some((item) => item.id === incoming.id);
            if (exists) {
              return prev.map((item) => (item.id === incoming.id ? { ...item, ...incoming } : item));
            }
            return [incoming, ...prev];
          });
        } catch {
          // Ignore malformed SSE anomaly payload
        }
      });
    }
    return () => {
      eventSource?.close();
      clearTimeout(retryTimer.current);
      requestVersion.current += 1;
    };
  }, [load]);

  const refetch = useCallback(() => load(), [load]);

  const applyAnomalyUpdate = useCallback((anomalyId, patch) => {
    setAnomalies((prev) => prev.map((item) => (item.id === anomalyId ? { ...item, ...patch } : item)));
  }, []);

  const syncedMetrics = useMemo(() => {
    if (!metrics) return null;
    if (metrics.source !== 'live_db' && anomalies.length === 0) return metrics;
    const active = anomalies.filter((a) => !['RESOLVED', 'IGNORED'].includes(String(a?.status || 'OPEN').toUpperCase()));
    const wasteVnd = active.reduce((sum, a) => sum + Number(a?.estimated_waste_vnd ?? 0), 0);
    const wasteUsd = active.reduce((sum, a) => sum + Number(a?.estimated_waste_usd ?? 0), 0);
    return {
      ...metrics,
      total_anomalies_detected: active.length,
      estimated_waste_cost_vnd: Math.round(wasteVnd),
      estimated_waste_cost_usd: Number(wasteUsd.toFixed(2)),
    };
  }, [metrics, anomalies]);

  return { metrics: syncedMetrics, timeSeries, livePoint, anomalies, forecast, loading, error, lastUpdated, refetch, applyAnomalyUpdate };
}
