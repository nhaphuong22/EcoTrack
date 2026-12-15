/**
 * Normalize sub-hourly live telemetry readings into hourly kWh/h rate so UI thresholds
 * remain consistent whether readings represent 3-second ticks or hourly aggregates.
 */
export function getZoneHourlyKwh(reading) {
  const raw = reading?.meter_reading_kwh;
  if (!Number.isFinite(raw)) return null;
  const interval = reading?.interval_seconds;
  if (Number.isFinite(interval) && interval > 0 && interval < 3600) {
    return raw * (3600 / interval);
  }
  return raw;
}

export function formatZoneKwh(reading) {
  const value = getZoneHourlyKwh(reading);
  if (!Number.isFinite(value)) return null;
  const isSubHourly = Number.isFinite(reading?.interval_seconds) && reading.interval_seconds > 0 && reading.interval_seconds < 3600;
  const formatted = value > 0 && value < 1 ? value.toFixed(4) : value.toFixed(1);
  return isSubHourly ? `${formatted} kWh/h` : `${formatted} kWh`;
}
