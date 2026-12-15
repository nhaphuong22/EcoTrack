import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import EventEmitter from 'events';

const mockPrisma = {
  $queryRaw: vi.fn(),
  meterReading: {
    findMany: vi.fn(),
  },
  anomalyEvent: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
  },
};
global.__mockPrisma = mockPrisma;

import request from 'supertest';
import app from './helpers/adminApp';
import { getHourlyBuildingSeries, getCurrentBuildingLivePoint } from '../src/utils/liveSeries';
import { evaluateLiveReadings } from '../src/services/anomalyService';
import { listActiveFaultKeys } from '../src/services/ingestService';
import { readingEmitter } from '../src/services/readingStreamService';
import streamRouter from '../src/routes/stream';

describe('Live DB forecast & live anomaly detection bridge', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.meterReading.findMany.mockResolvedValue([]);
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.anomalyEvent.findFirst.mockResolvedValue(null);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('aggregates completed UTC hours without double-counting building seeds + zone rows', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      // Hour 1 has both a building seed row and zone rows -> the zone sum (15 + 25 = 40) wins over the seed (180)
      { hour: new Date('2026-11-17T10:00:00Z'), zone_sum: 40, total_sum: 180, temp: 28 },
      // Hour 2 has only the building seed -> uses 190
      { hour: new Date('2026-11-17T11:00:00Z'), zone_sum: null, total_sum: 190, temp: 27 },
    ]);

    const series = await getHourlyBuildingSeries('office_tower_01', 48);
    expect(series).toHaveLength(2);
    expect(series[0]).toEqual({
      timestamp: '2026-11-17T10:00:00.000Z',
      meter_reading_kwh: 40,
      outdoor_temperature_c: 28,
    });
    expect(series[1]).toEqual({
      timestamp: '2026-11-17T11:00:00.000Z',
      meter_reading_kwh: 190,
      outdoor_temperature_c: 27,
    });
  });

  it('uses POST /internal/forecast/predict when >= 24 hourly DB buckets exist', async () => {
    const startMs = Date.now() - 26 * 3600 * 1000;
    const rows = Array.from({ length: 25 }, (_, i) => ({
      timestamp: new Date(startMs + i * 3600 * 1000),
      zone_id: 'z1',
      meter_reading_kwh: 20 + i,
      outdoor_temperature_c: 27,
    }));
    mockPrisma.$queryRaw.mockResolvedValueOnce(rows.map((r) => ({ hour: r.timestamp, zone_sum: r.meter_reading_kwh, total_sum: null, temp: r.outdoor_temperature_c })));
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ building_id: 'office_tower_01', horizon_hours: 24, source: 'live_db', forecast: [] }),
    });

    const res = await request(app).get('/api/v1/forecast/predict');
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('live_db');
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/internal/forecast/predict'),
      expect.objectContaining({ method: 'POST' })
    );
    const forecastPayload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(forecastPayload).toEqual(expect.objectContaining({
      building_id: 'office_tower_01',
      recent_readings: expect.any(Array),
    }));
  });

  it('persists live anomaly events with 10-min cooldown and emits SSE anomaly event', async () => {
    const now = new Date();
    const prevTs = new Date(now.getTime() - 3000);
    mockPrisma.meterReading.findMany.mockResolvedValue([
      { timestamp: prevTs, meter_reading_kwh: 0.015 },
    ]);

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ([{
        building_id: 'office_tower_01',
        zone_id: 'z3',
        meter_id: 'meter-z3',
        timestamp: now.toISOString(),
        subsystem: 'Khu vực z3 (Live)',
        severity: 'CRITICAL',
        anomaly_score: 0.89,
        actual_kwh: 45.2,
        predicted_kwh: 18.0,
        delta_kwh: 27.2,
        outdoor_temp_c: 36.5,
        estimated_waste_vnd: 84320,
        estimated_waste_usd: 3.4,
        description: 'Live load spike (2.51x expected rate)',
        suggested_action: 'Inspect HVAC',
      }]),
    });

    mockPrisma.anomalyEvent.create.mockImplementation(async ({ data }) => ({
      ...data,
      timestamp: new Date(data.timestamp),
    }));

    // Subscribe SSE client to verify event: anomaly emission
    const req = new EventEmitter();
    req.query = { building_id: 'office_tower_01' };
    const writes = [];
    const res = { setHeader: vi.fn(), flushHeaders: vi.fn(), write: (msg) => writes.push(msg), end: vi.fn() };
    const route = streamRouter.stack.find((s) => s.route?.path === '/readings');
    route.route.stack[0].handle(req, res);

    const intervalMap = new Map([[`office_tower_01:z3:${now.toISOString()}`, 3]]);
    const created = await evaluateLiveReadings([{
      building_id: 'office_tower_01',
      zone_id: 'z3',
      meter_id: 'meter-z3',
      timestamp: now,
      meter_reading_kwh: 0.0377,
      outdoor_temperature_c: 36.5,
    }], intervalMap);

    expect(created).toHaveLength(1);
    const scorePayload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(scorePayload).toEqual(expect.objectContaining({ items: expect.any(Array) }));
    expect(created[0].id).toMatch(/^ANOM-LIVE-/);
    expect(mockPrisma.anomalyEvent.create).toHaveBeenCalledTimes(1);
    expect(writes.some((w) => w.startsWith('event: anomaly\n'))).toBe(true);

    // Cooldown: same meter within 10 minutes with lower reading does not create a duplicate row
    mockPrisma.anomalyEvent.findFirst.mockResolvedValueOnce({
      id: created[0].id,
      actual_reading: 45.2,
      anomaly_score: 0.89,
    });
    const dup = await evaluateLiveReadings([{
      building_id: 'office_tower_01',
      zone_id: 'z3',
      meter_id: 'meter-z3',
      timestamp: now,
      meter_reading_kwh: 0.0377,
      outdoor_temperature_c: 36.5,
    }], intervalMap);
    expect(dup).toHaveLength(0);
    expect(mockPrisma.anomalyEvent.create).toHaveBeenCalledTimes(1);

    req.emit('close');
    expect(readingEmitter.listenerCount('anomaly')).toBe(0);
  });

  it('skips downtime restart gaps when reconstructing recent_meter_hourly_kwhs for sub-minute readings', async () => {
    const now = new Date();
    // First 4 prior readings are normal 4s ticks (0.02 kWh / 4s = 18 kWh/h), preceded by a 10-minute restart gap (0.02 kWh / 600s)
    mockPrisma.meterReading.findMany.mockResolvedValue([
      { timestamp: new Date(now.getTime() - 4000), meter_reading_kwh: 0.02, outdoor_temperature_c: 26.0 },
      { timestamp: new Date(now.getTime() - 8000), meter_reading_kwh: 0.02, outdoor_temperature_c: 25.5 },
      { timestamp: new Date(now.getTime() - 12000), meter_reading_kwh: 0.02, outdoor_temperature_c: 26.5 },
      { timestamp: new Date(now.getTime() - 16000), meter_reading_kwh: 0.02, outdoor_temperature_c: 26.0 },
      { timestamp: new Date(now.getTime() - 616000), meter_reading_kwh: 0.02, outdoor_temperature_c: 25.0 },
    ]);

    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] });

    const intervalMap = new Map([[`office_tower_01:z1:${now.toISOString()}`, 4]]);
    await evaluateLiveReadings([{
      building_id: 'office_tower_01',
      zone_id: 'z1',
      meter_id: 'meter-z1',
      timestamp: now,
      meter_reading_kwh: 0.02,
      outdoor_temperature_c: 29.0,
    }], intervalMap);

    const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(payload.items[0].recent_meter_hourly_kwhs).toEqual([18, 18, 18]);
    expect(payload.items[0].expected_temperature_c).toBe(26.0);
  });

  it('GET /api/v1/energy/metrics aggregates live DB series and active anomalies when >= 24h exist', async () => {
    const startMs = Date.now() - 26 * 3600 * 1000;
    const rows = Array.from({ length: 25 }, (_, i) => ({
      timestamp: new Date(startMs + i * 3600 * 1000),
      zone_id: 'z1',
      meter_reading_kwh: 100 + i,
      outdoor_temperature_c: 26,
    }));
    mockPrisma.$queryRaw.mockResolvedValueOnce(rows.map((r) => ({ hour: r.timestamp, zone_sum: r.meter_reading_kwh, total_sum: null, temp: r.outdoor_temperature_c })));
    mockPrisma.anomalyEvent.findMany.mockResolvedValueOnce([
      {
        id: 'ANOM-LIVE-1',
        status: 'OPEN',
        snapshot: { estimated_waste_vnd: 33179, estimated_waste_usd: 1.34 },
      },
    ]);
    await request(app).post('/api/v1/energy/cache/clear');

    const res = await request(app).get('/api/v1/energy/metrics');
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('live_db');
    expect(res.body.total_anomalies_detected).toBe(1);
    expect(res.body.estimated_waste_cost_vnd).toBe(33179);
    expect(res.body.estimated_waste_cost_usd).toBe(1.34);
  });

  it('computes scaled live_point from current-hour ticks and includes it in /api/v1/energy/timeseries', async () => {
    const now = new Date();
    const hourStart = new Date(Date.UTC(
      now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), 0, 10, 0
    ));
    const t2 = new Date(hourStart.getTime());
    const t1 = new Date(t2.getTime() - 3000);

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      { timestamp: t2, zone_sum: 0.2, total_sum: 0.2, temp: 29.5 },
      { timestamp: t1, zone_sum: 0.15, total_sum: 0.15, temp: 29.0 },
    ]);

    const livePoint = await getCurrentBuildingLivePoint('office_tower_01');
    expect(livePoint).toEqual({
      timestamp: t2.toISOString(),
      meter_reading_kwh: 240,
      outdoor_temperature_c: 29.5,
      is_live: true,
    });

    await request(app).post('/api/v1/energy/cache/clear');
    // Call 1: getHourlyBuildingSeries (<25h so GET fallback), Call 2: getCurrentBuildingLivePoint
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { timestamp: t2, zone_sum: 0.25, total_sum: null, temp: 30.0 },
        { timestamp: t1, zone_sum: 0.15, total_sum: null, temp: 29.0 },
      ]);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ building_id: 'office_tower_01', data: [{ timestamp: '2026-12-15T14:00:00Z', meter_reading_kwh: 120 }] }),
    });

    const res = await request(app).get('/api/v1/energy/timeseries?limit=24');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.live_point).toEqual(expect.objectContaining({
      timestamp: t2.toISOString(),
      meter_reading_kwh: 300,
      is_live: true,
    }));
  });

  it('keeps fault active when IGNORED, snoozes briefly then re-alerts, and stops only on RESOLVED without false alerts while cooling', async () => {
    const now = new Date();
    mockPrisma.meterReading.findMany.mockResolvedValue([
      { timestamp: new Date(now.getTime() - 3000), meter_reading_kwh: 0.015 },
    ]);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ([{
        building_id: 'office_tower_01',
        zone_id: 'z3',
        meter_id: 'meter-z3',
        timestamp: now.toISOString(),
        subsystem: 'Khu vực z3 (Live)',
        severity: 'CRITICAL',
        anomaly_score: 0.9,
        actual_kwh: 48.0,
        predicted_kwh: 18.0,
        delta_kwh: 30.0,
        outdoor_temp_c: 42.0,
      }]),
    });
    mockPrisma.anomalyEvent.create.mockImplementation(async ({ data }) => ({
      ...data,
      timestamp: new Date(data.timestamp),
    }));

    const intervalMap = new Map([[`office_tower_01:z3:${now.toISOString()}`, 3]]);

    // 1. ACKNOWLEDGED incident stays protected from duplicate OPEN creation
    mockPrisma.anomalyEvent.findFirst.mockResolvedValueOnce({
      id: 'ANOM-LIVE-ACK',
      status: 'ACKNOWLEDGED',
      actual_reading: 45.0,
      snapshot: { outdoor_temp_c: 40.0 },
    });
    expect(await evaluateLiveReadings([{
      building_id: 'office_tower_01', zone_id: 'z3', meter_id: 'meter-z3', timestamp: now, meter_reading_kwh: 0.04, outdoor_temperature_c: 42,
    }], intervalMap)).toHaveLength(0);

    // 2. Newly RESOLVED incident suppresses repeat alerts during 45s cooling grace period
    mockPrisma.anomalyEvent.findFirst.mockResolvedValueOnce({
      id: 'ANOM-LIVE-RES',
      status: 'RESOLVED',
      actual_reading: 60.0,
      snapshot: { outdoor_temp_c: 48.0 },
      status_history: [{ status: 'RESOLVED', updated_at: new Date(now.getTime() - 6000).toISOString() }],
      timestamp: new Date(now.getTime() - 20000),
    });
    expect(await evaluateLiveReadings([{
      building_id: 'office_tower_01', zone_id: 'z3', meter_id: 'meter-z3', timestamp: now, meter_reading_kwh: 0.04, outdoor_temperature_c: 42,
    }], intervalMap)).toHaveLength(0);

    // 3. IGNORED incident snoozes <18s, then re-alerts if fault still burns >=18s later
    mockPrisma.anomalyEvent.findFirst.mockResolvedValueOnce({
      id: 'ANOM-LIVE-IGN',
      status: 'IGNORED',
      actual_reading: 55.0,
      snapshot: { outdoor_temp_c: 48.0 },
      status_history: [{ status: 'IGNORED', updated_at: new Date(now.getTime() - 5000).toISOString() }],
      timestamp: new Date(now.getTime() - 10000),
    });
    expect(await evaluateLiveReadings([{
      building_id: 'office_tower_01', zone_id: 'z3', meter_id: 'meter-z3', timestamp: now, meter_reading_kwh: 0.04, outdoor_temperature_c: 42,
    }], intervalMap)).toHaveLength(0);

    mockPrisma.anomalyEvent.findFirst.mockResolvedValueOnce({
      id: 'ANOM-LIVE-IGN',
      status: 'IGNORED',
      actual_reading: 55.0,
      snapshot: { outdoor_temp_c: 48.0 },
      status_history: [{ status: 'IGNORED', updated_at: new Date(now.getTime() - 25000).toISOString() }],
      timestamp: new Date(now.getTime() - 30000),
    });
    expect(await evaluateLiveReadings([{
      building_id: 'office_tower_01', zone_id: 'z3', meter_id: 'meter-z3', timestamp: now, meter_reading_kwh: 0.04, outdoor_temperature_c: 42,
    }], intervalMap)).toHaveLength(1);

    // 4. listActiveFaultKeys keeps recent IGNORED fault active, clears when newest row is RESOLVED
    mockPrisma.anomalyEvent.findMany.mockResolvedValueOnce([
      { building_id: 'office_tower_01', status: 'IGNORED', snapshot: { zone_id: 'z3' } },
    ]);
    expect(await listActiveFaultKeys()).toEqual([{ building_id: 'office_tower_01', zone_id: 'z3' }]);

    mockPrisma.anomalyEvent.findMany.mockResolvedValueOnce([
      { building_id: 'office_tower_01', status: 'RESOLVED', snapshot: { zone_id: 'z3' } },
      { building_id: 'office_tower_01', status: 'IGNORED', snapshot: { zone_id: 'z3' } },
    ]);
    expect(await listActiveFaultKeys()).toEqual([]);
  });
});
