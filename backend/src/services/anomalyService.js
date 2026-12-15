const { randomUUID } = require('crypto');
const prisma = require('../db');
const { energyCache } = require('../utils/cache');
const { callAIService } = require('../utils/aiClient');
const { getHourlyBuildingSeries } = require('../utils/liveSeries');
const readingStreamService = require('./readingStreamService');
const { sendAnomalyAlertEmail } = require('./mailService');

const VALID_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'IGNORED'];
const STATUS_LABELS_VI = {
  OPEN: 'Chưa xử lý',
  ACKNOWLEDGED: 'Đang xử lý',
  RESOLVED: 'Đã xử lý',
  IGNORED: 'Đã bỏ qua',
};
const ALLOWED_TRANSITIONS = {
  OPEN: new Set(['ACKNOWLEDGED', 'RESOLVED', 'IGNORED']),
  ACKNOWLEDGED: new Set(['RESOLVED', 'IGNORED']),
  RESOLVED: new Set([]),
  IGNORED: new Set([]),
};

function conflict() {
  const error = new Error('Incident changed during this update. Reload and try again.');
  error.status = 409;
  return error;
}

async function findNotificationRecipients(buildingId, zoneId = null) {
  const byEmail = new Map();
  const addRecipient = (user, roleLabel) => {
    const email = user?.email?.trim().toLowerCase();
    if (!email) return;
    if (!byEmail.has(email)) {
      byEmail.set(email, { email, name: user.name || roleLabel, roleLabel });
    }
  };

  try {
    if (typeof prisma.buildingStaff?.findMany === 'function') {
      const staff = await prisma.buildingStaff.findMany({
        where: { building_id: buildingId },
        include: { user: { select: { name: true, email: true } } },
      });
      for (const s of staff) {
        const label = s.role === 'MANAGER' ? 'Quản lý tòa nhà' : s.role === 'TECHNICIAN' ? 'Kỹ thuật viên' : 'Quản trị';
        addRecipient(s.user, label);
      }
    }

    if (zoneId && typeof prisma.zone?.findFirst === 'function') {
      const zone = await prisma.zone.findFirst({
        where: { id: zoneId, building_id: buildingId },
        include: {
          unit: {
            include: {
              households: {
                where: { ends_at: null },
                include: {
                  members: {
                    where: { ends_at: null },
                    include: { user: { select: { name: true, email: true } } },
                  },
                },
              },
            },
          },
        },
      });
      for (const h of zone?.unit?.households || []) {
        for (const m of h.members || []) {
          addRecipient(m.user, m.role === 'OWNER' ? 'Chủ căn hộ' : 'Cư dân');
        }
      }
    }
  } catch (err) {
    console.warn('[alert] Could not resolve notification recipients:', err.message);
  }

  return [...byEmail.values()];
}

async function notifyAnomalyRecipients(anomalyOrId, { actor = 'operator', note = null } = {}) {
  let record = null;
  let dto = typeof anomalyOrId === 'object' && anomalyOrId !== null ? anomalyOrId : null;
  const anomalyId = dto ? dto.id : anomalyOrId;

  if (typeof prisma.anomalyEvent?.findUnique === 'function') {
    record = await prisma.anomalyEvent.findUnique({ where: { id: anomalyId } });
    if (!record && !dto) {
      const error = new Error(`Anomaly incident with ID '${anomalyId}' not found.`);
      error.status = 404;
      throw error;
    }
    if (record) dto = toEvent(record);
  }
  if (!dto) return { recipients: [], sent_count: 0 };

  const recipients = await findNotificationRecipients(dto.building_id, dto.zone_id || dto.snapshot?.zone_id || null);
  const deliveries = [];
  for (const r of recipients) {
    const result = await sendAnomalyAlertEmail({
      to: r.email,
      recipientName: r.name,
      recipientRoleLabel: r.roleLabel,
      anomaly: dto,
      operatorNote: note,
    });
    deliveries.push({ ...r, ...result });
  }

  const sentCount = deliveries.filter((d) => d.sent).length;
  const summaryNames = deliveries.map((d) => `${d.roleLabel} (${d.email})`).join(', ') || 'Chưa có email quản lý/chủ hộ gán vào khu vực';
  const entry = {
    type: 'notification',
    status: dto.status || 'OPEN',
    note: note
      ? `${note} — Đã phát cảnh báo tới: ${summaryNames}`
      : `Đã phát cảnh báo khẩn tới: ${summaryNames}`,
    recipients: deliveries.map((d) => ({ email: d.email, role: d.roleLabel, sent: d.sent, reason: d.reason || null })),
    updated_at: new Date().toISOString(),
    actor,
  };

  if (record && typeof prisma.anomalyEvent?.update === 'function') {
    const history = Array.isArray(record.status_history) ? record.status_history : [];
    const updated = await prisma.anomalyEvent.update({
      where: { id: record.id },
      data: { status_history: [...history, entry] },
    });
    dto = toEvent(updated);
    readingStreamService.broadcastAnomaly(dto);
    energyCache.clear();
  }

  return {
    id: dto.id,
    recipients: deliveries,
    sent_count: sentCount,
    status_history: dto.status_history || [entry],
    message: deliveries.length > 0
      ? `Đã gửi thông báo tới ${deliveries.length} người liên quan (${sentCount} email qua SMTP).`
      : 'Đã ghi nhận yêu cầu cảnh báo (chưa có email quản lý/chủ hộ gán vào khu vực này).',
  };
}

async function updateAnomalyStatus(anomalyId, status, note = null, options = {}) {
  if (!VALID_STATUSES.includes(status)) {
    const error = new Error(`Invalid status: ${status}`);
    error.status = 422;
    throw error;
  }
  let record = await prisma.anomalyEvent.findUnique({ where: { id: anomalyId } });
  if (!record) {
    await syncAnomaliesFromAI();
    record = await prisma.anomalyEvent.findUnique({ where: { id: anomalyId } });
  }
  if (!record) {
    const error = new Error(`Anomaly incident with ID '${anomalyId}' not found.`);
    error.status = 404;
    throw error;
  }
  const currentStatus = String(record.status || 'OPEN').toUpperCase();
  if (currentStatus === status) {
    const error = new Error(`Sự cố đã ở trạng thái "${STATUS_LABELS_VI[status] || status}", không thể ghi nhận lặp lại.`);
    error.status = 409;
    throw error;
  }
  if (ALLOWED_TRANSITIONS[currentStatus] && !ALLOWED_TRANSITIONS[currentStatus].has(status)) {
    const error = new Error(
      `Không thể chuyển trạng thái sự cố từ "${STATUS_LABELS_VI[currentStatus] || currentStatus}" sang "${STATUS_LABELS_VI[status] || status}".`
    );
    error.status = 409;
    throw error;
  }
  const updatedAt = new Date().toISOString();
  const history = Array.isArray(record.status_history) ? record.status_history : [];
  const nextHistory = [...history, {
    previous_status: record.status, status, note, updated_at: updatedAt,
    actor: options.actor || 'operator',
  }];
  // Compare the audit history too: two notes on the same status must not overwrite.
  const result = await prisma.anomalyEvent.updateMany({
    where: { id: anomalyId, status: record.status, status_history: { equals: history } },
    data: { status, status_history: nextHistory },
  });
  if (result.count !== 1) throw conflict();
  energyCache.clear();

  let updatedDto = toEvent({ ...record, status, status_history: nextHistory });
  let notifications = null;
  if (options.notify) {
    notifications = await notifyAnomalyRecipients(updatedDto, { actor: options.actor || 'operator', note });
    if (notifications?.status_history) {
      updatedDto = { ...updatedDto, status_history: notifications.status_history };
    }
  } else {
    readingStreamService.broadcastAnomaly(updatedDto);
  }

  return {
    id: anomalyId, previous_status: record.status, current_status: status,
    updated_at: updatedAt, note,
    status_history: updatedDto.status_history,
    ...(notifications ? { notifications } : {}),
    message: `Incident status successfully updated from '${record.status}' to '${status}'.`,
  };
}

async function persistEvents(events) {
  for (const ev of events) {
    await prisma.anomalyEvent.upsert({
      where: { id: ev.id },
      // Preserve the original evidence, status, and notes on repeated detections.
      update: {},
      create: {
        id: ev.id, building_id: ev.building_id || 'office_tower_01',
        timestamp: new Date(ev.timestamp),
        actual_reading: ev.actual_kwh ?? ev.actual_reading ?? 0,
        anomaly_score: ev.anomaly_score ?? 0,
        severity: (ev.severity || 'LOW').toUpperCase(),
        suggested_action: ev.suggested_action || ev.description || null,
        status: 'OPEN', snapshot: ev, status_history: [],
      },
    });
  }
}

async function syncAnomaliesFromAI() {
  try {
    const events = await callAIService('/internal/anomalies/detect');
    if (Array.isArray(events)) await persistEvents(events);
  } catch (err) {
    console.warn('Could not sync anomalies from AI service:', err.message);
  }
}

function toEvent(record) {
  const snapshot = record.snapshot || {};
  return {
    // Legacy incidents have no model snapshot: unknown estimates stay unknown.
    subsystem: null, predicted_kwh: null, delta_kwh: null, outdoor_temp_c: null,
    estimated_waste_vnd: null, estimated_waste_usd: null, description: null,
    ...snapshot,
    id: record.id, building_id: record.building_id,
    timestamp: record.timestamp.toISOString(),
    severity: record.severity.charAt(0).toUpperCase() + record.severity.slice(1).toLowerCase(),
    actual_kwh: record.actual_reading, anomaly_score: record.anomaly_score,
    status: record.status, suggested_action: record.suggested_action,
    status_history: record.status_history || [],
  };
}

async function listAnomalies() {
  let rawEvents = [];
  try {
    const events = await callAIService('/internal/anomalies/detect');
    if (Array.isArray(events)) rawEvents = events;
  } catch (err) {
    console.warn('AI anomaly detection unavailable:', err.message);
  }
  try {
    await persistEvents(rawEvents);
  } catch (err) {
    console.warn('Could not persist detected incidents:', err.message);
  }
  // Union the current detection window and stored incidents. Unresolved incidents
  // must remain visible after they leave the model window.
  const merged = new Map(rawEvents.map((ev) => [ev.id, { ...ev, status: 'OPEN' }]));
  try {
    const records = await prisma.anomalyEvent.findMany({ orderBy: { timestamp: 'desc' } });
    for (const record of records) merged.set(record.id, toEvent(record));
  } catch (err) {
    console.warn('Incident persistence unavailable:', err.message);
  }
  return [...merged.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

const LIVE_COOLDOWN_MS = 10 * 60 * 1000;
const LIVE_MAX_AGE_MS = 15 * 60 * 1000;
const COOLING_GRACE_MS = 45 * 1000;
const IGNORE_SNOOZE_MS = 18 * 1000;

function getStatusTransitionMs(record, targetStatus) {
  const history = Array.isArray(record?.status_history) ? record.status_history : [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (String(history[i]?.status || '').toUpperCase() === targetStatus && history[i]?.updated_at) {
      const parsed = Date.parse(history[i].updated_at);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  if (record?.timestamp instanceof Date) return record.timestamp.getTime();
  const parsedTs = Date.parse(record?.timestamp);
  return Number.isFinite(parsedTs) ? parsedTs : 0;
}

async function evaluateLiveReadings(insertedReadings, intervalByKey = new Map()) {
  if (!Array.isArray(insertedReadings) || insertedReadings.length === 0 || insertedReadings.length > 20) {
    return [];
  }
  if (typeof prisma.anomalyEvent?.findFirst !== 'function' || typeof prisma.meterReading?.findMany !== 'function') {
    return [];
  }

  const nowMs = Date.now();
  const candidates = insertedReadings.filter((r) => {
    const tsMs = (r.timestamp instanceof Date ? r.timestamp : new Date(r.timestamp)).getTime();
    return Number.isFinite(tsMs) && Math.abs(nowMs - tsMs) <= LIVE_MAX_AGE_MS;
  });
  if (candidates.length === 0) return [];

  try {
    const bldgSeriesCache = new Map();
    const items = [];

    for (const r of candidates) {
      const ts = r.timestamp instanceof Date ? r.timestamp : new Date(r.timestamp);
      const tsIso = ts.toISOString();
      const key = `${r.building_id}:${r.zone_id || ''}:${tsIso}`;

      let bldgSeries = bldgSeriesCache.get(r.building_id);
      if (!bldgSeries) {
        bldgSeries = (await getHourlyBuildingSeries(r.building_id, 48)).map((p) => p.meter_reading_kwh);
        bldgSeriesCache.set(r.building_id, bldgSeries);
      }

      const prior = r.meter_id ? await prisma.meterReading.findMany({
        where: { meter_id: r.meter_id, timestamp: { lt: ts } },
        orderBy: { timestamp: 'desc' },
        take: 20,
      }) : [];

      let intervalSec = intervalByKey.get(key);
      if (!intervalSec && prior.length > 0) {
        const dt = (ts.getTime() - prior[0].timestamp.getTime()) / 1000;
        if (dt > 0 && dt <= 3600) intervalSec = dt;
      }
      if (!intervalSec) intervalSec = 3600;

      const liveHourlyKwhs = [];
      const hourlyBucketKwhs = [];
      const maxLiveDt = Math.max(60, intervalSec * 5);
      for (let i = 0; i < prior.length - 1; i += 1) {
        const dt = (prior[i].timestamp.getTime() - prior[i + 1].timestamp.getTime()) / 1000;
        if (intervalSec <= 60) {
          // Ignore server-restart or backfill-transition gaps so sub-minute readings are not divided by multi-minute downtime.
          if (dt >= 1 && dt <= maxLiveDt) {
            liveHourlyKwhs.push(prior[i].meter_reading_kwh * (3600 / dt));
          } else if (dt >= 3590 && dt <= 3610) {
            hourlyBucketKwhs.push(prior[i].meter_reading_kwh * (3600 / dt));
          }
        } else if (dt >= 1 && dt <= Math.max(7200, intervalSec * 2)) {
          liveHourlyKwhs.push(prior[i].meter_reading_kwh * (3600 / Math.min(dt, 3600)));
        }
      }
      const meterHourlyKwhs = liveHourlyKwhs.length >= 3 ? liveHourlyKwhs : hourlyBucketKwhs;
      const priorTemps = prior
        .map((p) => p.outdoor_temperature_c)
        .filter((v) => typeof v === 'number' && Number.isFinite(v))
        .sort((a, b) => a - b);
      const expectedTempC = priorTemps.length >= 3 ? priorTemps[Math.floor(priorTemps.length / 2)] : null;

      items.push({
        building_id: r.building_id,
        zone_id: r.zone_id || null,
        meter_id: r.meter_id || null,
        timestamp: tsIso,
        meter_reading_kwh: r.meter_reading_kwh,
        interval_seconds: intervalSec,
        outdoor_temperature_c: r.outdoor_temperature_c ?? null,
        expected_temperature_c: expectedTempC,
        recent_meter_hourly_kwhs: meterHourlyKwhs,
        recent_building_hourly_kwhs: bldgSeries,
      });
    }

    const flagged = await callAIService('/internal/anomalies/score', {
      method: 'POST',
      body: { items },
    });
    if (!Array.isArray(flagged) || flagged.length === 0) return [];

    const persisted = [];
    for (const ev of flagged) {
      const evTs = new Date(ev.timestamp);
      const cooldownSince = new Date(evTs.getTime() - LIVE_COOLDOWN_MS);
      const existing = ev.meter_id ? await prisma.anomalyEvent.findFirst({
        where: {
          building_id: ev.building_id,
          meter_id: ev.meter_id,
          timestamp: { gte: cooldownSince },
        },
        orderBy: { timestamp: 'desc' },
      }) : null;

      if (existing) {
        const existingStatus = String(existing.status || 'OPEN').toUpperCase();
        const prevTemp = existing.snapshot?.outdoor_temp_c;
        const isEscalating = ev.actual_kwh > existing.actual_reading
          || (Number.isFinite(ev.outdoor_temp_c) && Number.isFinite(prevTemp) && ev.outdoor_temp_c > prevTemp);

        if (existingStatus === 'OPEN') {
          if (isEscalating && typeof prisma.anomalyEvent.update === 'function') {
            const updated = await prisma.anomalyEvent.update({
              where: { id: existing.id },
              data: {
                timestamp: evTs,
                actual_reading: Math.max(existing.actual_reading, ev.actual_kwh),
                anomaly_score: Math.max(existing.anomaly_score, ev.anomaly_score),
                severity: ev.severity,
                suggested_action: ev.suggested_action,
                snapshot: { ...ev, id: existing.id },
              },
            });
            const dto = toEvent(updated);
            readingStreamService.broadcastAnomaly(dto);
            persisted.push(dto);
          }
          continue;
        }

        if (existingStatus === 'ACKNOWLEDGED') {
          // Do not spawn duplicate OPEN alerts while operators are actively handling it.
          continue;
        }

        if (existingStatus === 'RESOLVED') {
          const resolvedAtMs = getStatusTransitionMs(existing, 'RESOLVED');
          const stillCooling = evTs.getTime() - resolvedAtMs < COOLING_GRACE_MS
            && ev.actual_kwh <= existing.actual_reading * 1.05
            && (!Number.isFinite(ev.outdoor_temp_c) || !Number.isFinite(prevTemp) || ev.outdoor_temp_c <= prevTemp + 1);
          if (stillCooling) continue;
        } else if (existingStatus === 'IGNORED') {
          const ignoredAtMs = getStatusTransitionMs(existing, 'IGNORED');
          if (evTs.getTime() - ignoredAtMs < IGNORE_SNOOZE_MS) continue;
        }
      }

      const id = `ANOM-LIVE-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const created = await prisma.anomalyEvent.create({
        data: {
          id,
          building_id: ev.building_id,
          meter_id: ev.meter_id || null,
          timestamp: evTs,
          actual_reading: ev.actual_kwh,
          anomaly_score: ev.anomaly_score,
          severity: ev.severity,
          suggested_action: ev.suggested_action || ev.description || null,
          status: 'OPEN',
          snapshot: { ...ev, id },
          status_history: [],
        },
      });
      const dto = toEvent(created);
      readingStreamService.broadcastAnomaly(dto);
      persisted.push(dto);
      if (String(dto.severity).toUpperCase() === 'CRITICAL') {
        void notifyAnomalyRecipients(dto, { actor: 'auto-alert' }).catch(() => {});
      }
    }
    if (persisted.length > 0) energyCache.clear();
    return persisted;
  } catch (err) {
    console.warn('Live anomaly scoring skipped:', err.message);
    return [];
  }
}

module.exports = {
  updateAnomalyStatus,
  syncAnomaliesFromAI,
  listAnomalies,
  evaluateLiveReadings,
  notifyAnomalyRecipients,
  findNotificationRecipients,
};
