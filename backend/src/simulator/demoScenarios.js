const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');

const DEFAULT_TRIGGER_FILE = path.join(os.tmpdir(), 'ecotrack-demo-spike.json');

const DEMO_SCENARIOS = {
  leak: {
    name: 'leak',
    label: 'Rò rỉ điện / Chạm mass âm tường',
    multiplier: 1.75,
    tempDelta: 0.0,
    minTempC: null,
    defaultTicks: null,
    description: 'Công suất tăng đều +75% nhưng nhiệt độ phòng bình thường; duy trì đến khi xử lý.',
  },
  fire: {
    name: 'fire',
    label: 'Chập điện / Nguy cơ cháy cục bộ',
    multiplier: 4.2,
    tempDelta: 20.0,
    minTempC: 48.0,
    defaultTicks: null,
    description: 'Dòng phóng hồ quang tăng 4.2x kèm tỏa nhiệt đột biến >= 48°C; giữ báo đỏ đến khi xử lý.',
  },
  hvac: {
    name: 'hvac',
    label: 'Quá tải HVAC / Kẹt van Chiller-AHU',
    multiplier: 2.5,
    tempDelta: 8.5,
    minTempC: null,
    defaultTicks: null,
    description: 'Phụ tải tăng 2.5x kèm nhiệt độ tăng +8.5°C; giữ báo động đến khi xử lý.',
  },
  afterhours: {
    name: 'afterhours',
    label: 'Quên tắt thiết bị / Quá tải ngoài giờ',
    multiplier: 2.3,
    tempDelta: 2.5,
    minTempC: null,
    defaultTicks: null,
    description: 'Tiêu thụ gấp 2.3x mức nền và tăng nhiệt nhẹ +2.5°C cho đến khi xử lý.',
  },
  thermal: {
    name: 'thermal',
    label: 'Mất điều hòa / Quá nhiệt cục bộ',
    multiplier: 1.1,
    tempDelta: 16.0,
    minTempC: 42.0,
    defaultTicks: null,
    description: 'Nhiệt độ tăng vọt >= 42°C dù phụ tải điện gần như không đổi (1.1x) đến khi xử lý.',
  },
};

function getTriggerFilePath(customPath = null) {
  return customPath || process.env.ECOTRACK_SPIKE_FILE || DEFAULT_TRIGGER_FILE;
}

function readSpikeState(triggerFile = null) {
  const filePath = getTriggerFilePath(triggerFile);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.untilResolved && Number(parsed.remainingTicks) <= 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeSpikeTrigger(options = {}, triggerFile = null) {
  const scenarioKey = String(options.scenario || 'hvac').toLowerCase();
  const preset = DEMO_SCENARIOS[scenarioKey];
  if (!preset) {
    const valid = Object.keys(DEMO_SCENARIOS).join(', ');
    throw new Error(`Unknown scenario '${options.scenario}'. Valid scenarios: ${valid}`);
  }

  const buildingId = options.buildingId || 'office_tower_01';
  const zoneId = options.zoneId || (buildingId === 'office_tower_01' ? 'z3' : 'r1');
  const rawTicks = options.ticks ?? preset.defaultTicks;
  const untilResolved = rawTicks === null || rawTicks === undefined;
  const ticks = untilResolved ? null : Math.max(1, Math.min(100, Number.parseInt(rawTicks, 10) || 1));

  const payload = {
    id: randomUUID(),
    scenario: preset.name,
    label: preset.label,
    buildingId,
    zoneId,
    multiplier: Number(options.multiplier ?? preset.multiplier),
    tempDelta: Number(options.tempDelta ?? preset.tempDelta),
    minTempC: options.minTempC !== undefined ? options.minTempC : preset.minTempC,
    untilResolved,
    sawOpenIncident: false,
    phase: untilResolved ? 'ramping' : 'active',
    rampTicks: untilResolved ? Math.max(1, Number(options.rampTicks) || 5) : 0,
    rampStep: 0,
    coolTicks: untilResolved ? Math.max(0, options.coolTicks !== undefined ? Number(options.coolTicks) : 6) : 0,
    coolStep: 0,
    remainingTicks: ticks,
    createdAt: new Date().toISOString(),
  };

  const filePath = getTriggerFilePath(triggerFile);
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

function clearSpikeTrigger(triggerFile = null) {
  const filePath = getTriggerFilePath(triggerFile);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
}

function consumeSpikeForBuilding(buildingId, availableZones = [], triggerFile = null, activeFaults = null) {
  const state = readSpikeState(triggerFile);
  if (!state || state.buildingId !== buildingId) return null;
  if (Array.isArray(availableZones) && availableZones.length > 0 && !availableZones.includes(state.zoneId)) {
    return null;
  }

  const filePath = getTriggerFilePath(triggerFile);
  let phase = state.phase || 'active';
  let loadProgress = 1;
  let tempProgress = 1;

  if (state.untilResolved) {
    const stillOpen = Array.isArray(activeFaults)
      ? activeFaults.some((f) => f && f.building_id === buildingId && f.zone_id === state.zoneId)
      : false;

    if (Array.isArray(activeFaults) && phase !== 'cooling') {
      if (stillOpen && !state.sawOpenIncident) {
        state.sawOpenIncident = true;
      } else if (!stillOpen && state.sawOpenIncident) {
        if ((state.coolTicks || 0) <= 0) {
          clearSpikeTrigger(filePath);
          console.log(`[Simulator] Incident on ${buildingId}/${state.zoneId} resolved -> returning to normal operation.`);
          return null;
        }
        phase = 'cooling';
        state.phase = 'cooling';
        state.coolStep = 0;
        console.log(`[Simulator] Incident on ${buildingId}/${state.zoneId} resolved -> entering thermal cool-down.`);
      }
    }

    if (phase === 'cooling') {
      // Allow a newly reopened fault to re-escalate if triggered manually while cooling
      const nextCoolStep = (Number(state.coolStep) || 0) + 1;
      const totalCool = Math.max(1, Number(state.coolTicks) || 6);
      const remaining = Math.max(0, 1 - nextCoolStep / totalCool);
      if (remaining <= 0) {
        clearSpikeTrigger(filePath);
        console.log(`[Simulator] Cool-down complete on ${buildingId}/${state.zoneId} -> normal baseline restored.`);
        return null;
      }
      state.coolStep = nextCoolStep;
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
      loadProgress = Number(Math.pow(remaining, 2.2).toFixed(3));
      tempProgress = Number(Math.pow(remaining, 1.15).toFixed(3));
    } else {
      const totalRamp = Math.max(1, Number(state.rampTicks) || 5);
      const nextRamp = Math.min(totalRamp, (Number(state.rampStep) || 0) + 1);
      state.rampStep = nextRamp;
      phase = nextRamp < totalRamp ? 'ramping' : 'active';
      state.phase = phase;
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
      const progress = Number((nextRamp / totalRamp).toFixed(3));
      loadProgress = progress;
      tempProgress = progress;
    }
  } else {
    const nextRemaining = Number(state.remainingTicks) - 1;
    if (nextRemaining <= 0) {
      clearSpikeTrigger(filePath);
    } else {
      fs.writeFileSync(filePath, JSON.stringify({ ...state, remainingTicks: nextRemaining }, null, 2), 'utf8');
    }
  }

  return {
    zoneId: state.zoneId,
    multiplier: state.multiplier,
    tempDelta: state.tempDelta,
    minTempC: state.minTempC,
    scenario: state.scenario,
    label: state.label,
    phase,
    loadProgress,
    tempProgress,
  };
}

module.exports = {
  DEMO_SCENARIOS,
  DEFAULT_TRIGGER_FILE,
  getTriggerFilePath,
  readSpikeState,
  writeSpikeTrigger,
  clearSpikeTrigger,
  consumeSpikeForBuilding,
};
