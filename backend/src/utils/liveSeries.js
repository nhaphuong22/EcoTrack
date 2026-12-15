const prisma = require('../db');

// Aggregate completed UTC hours from meter_readings without double-counting building seeds + zone rows.
async function getHourlyBuildingSeries(buildingId = 'office_tower_01', hoursLimit = 72) {
  if (typeof prisma.$queryRaw !== 'function') return [];
  try {
    const now = new Date();
    const currentHourStart = new Date(Date.UTC(
      now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), 0, 0, 0
    ));
    const since = new Date(currentHourStart.getTime() - hoursLimit * 3600 * 1000);
    // Aggregate in SQL: readings arrive every few seconds, so pulling raw rows into Node took seconds.
    const rows = await prisma.$queryRaw`
      SELECT date_trunc('hour', "timestamp" AT TIME ZONE 'UTC') AS hour,
             SUM(meter_reading_kwh) FILTER (WHERE zone_id IS NOT NULL) AS zone_sum,
             SUM(meter_reading_kwh) FILTER (WHERE zone_id IS NULL) AS total_sum,
             AVG(outdoor_temperature_c) AS temp
        FROM meter_readings
       WHERE building_id = ${buildingId} AND "timestamp" >= ${since} AND "timestamp" < ${currentHourStart}
       GROUP BY 1 ORDER BY 1`;
    if (!Array.isArray(rows) || rows.length === 0) return [];

    // Prefer the zone sum so building-total seed rows are not double counted.
    return rows.map((r) => ({
      timestamp: new Date(r.hour).toISOString(),
      meter_reading_kwh: Number((r.zone_sum ?? r.total_sum ?? 0).toFixed(4)),
      outdoor_temperature_c: r.temp == null ? 26.0 : Number(r.temp.toFixed(2)),
    }));
  } catch (err) {
    console.warn('Could not aggregate live hourly series from DB:', err.message);
    return [];
  }
}

async function getCurrentBuildingLivePoint(buildingId = 'office_tower_01') {
  if (typeof prisma.$queryRaw !== 'function') return null;
  try {
    const now = new Date();
    const currentHourStart = new Date(Date.UTC(
      now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), 0, 0, 0
    ));
    // Look back up to 10 minutes before the hour boundary so the first tick of a new hour still has dt.
    const lookbackStart = new Date(Math.min(currentHourStart.getTime(), now.getTime() - 10 * 60 * 1000));
    const rows = await prisma.$queryRaw`
      SELECT "timestamp",
             SUM(meter_reading_kwh) FILTER (WHERE zone_id IS NOT NULL) AS zone_sum,
             SUM(meter_reading_kwh) FILTER (WHERE zone_id IS NULL) AS total_sum,
             AVG(outdoor_temperature_c) AS temp
        FROM meter_readings
       WHERE building_id = ${buildingId} AND "timestamp" >= ${lookbackStart}
       GROUP BY "timestamp"
       ORDER BY "timestamp" DESC
       LIMIT 2`;
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const latest = rows[0];
    const latestTs = new Date(latest.timestamp);
    if (Number.isNaN(latestTs.getTime()) || latestTs < currentHourStart) return null;

    const latestKwh = Number(latest.zone_sum ?? latest.total_sum ?? 0);
    if (!Number.isFinite(latestKwh)) return null;

    let intervalSec = null;
    if (rows.length >= 2) {
      const prevTs = new Date(rows[1].timestamp);
      const dtSec = (latestTs.getTime() - prevTs.getTime()) / 1000;
      if (dtSec >= 0.5 && dtSec <= 300) {
        intervalSec = dtSec;
      } else if (dtSec >= 3590 && dtSec <= 3610) {
        intervalSec = 3600;
      }
    }

    if (intervalSec == null) {
      if (latestKwh < 5) return null;
      intervalSec = 3600;
    }

    return {
      timestamp: latestTs.toISOString(),
      meter_reading_kwh: Number((latestKwh * (3600 / intervalSec)).toFixed(2)),
      outdoor_temperature_c: latest.temp == null ? 26.0 : Number(Number(latest.temp).toFixed(2)),
      is_live: true,
    };
  } catch (err) {
    console.warn('Could not read live current-hour point from DB:', err.message);
    return null;
  }
}

module.exports = { getHourlyBuildingSeries, getCurrentBuildingLivePoint };
