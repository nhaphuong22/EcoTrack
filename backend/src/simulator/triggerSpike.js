const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const {
  DEMO_SCENARIOS,
  writeSpikeTrigger,
  clearSpikeTrigger,
  getTriggerFilePath,
} = require('./demoScenarios');

function parseTriggerArgs(args = process.argv.slice(2)) {
  const opts = {
    scenario: 'hvac',
    buildingId: 'office_tower_01',
    zoneId: null,
    ticks: null,
    clear: false,
    list: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if ((arg === '--scenario' || arg === '-s') && args[i + 1]) {
      opts.scenario = args[++i];
    } else if ((arg === '--building' || arg === '-b') && args[i + 1]) {
      opts.buildingId = args[++i];
    } else if ((arg === '--zone' || arg === '-z') && args[i + 1]) {
      opts.zoneId = args[++i];
    } else if ((arg === '--ticks' || arg === '-t') && args[i + 1]) {
      opts.ticks = Number.parseInt(args[++i], 10);
    } else if (arg === '--once') {
      opts.ticks = 1;
    } else if (arg === '--clear') {
      opts.clear = true;
    } else if (arg === '--list' || arg === '--help' || arg === '-h') {
      opts.list = true;
    } else if (!arg.startsWith('-') && DEMO_SCENARIOS[arg.toLowerCase()]) {
      opts.scenario = arg.toLowerCase();
    }
  }

  return opts;
}

function main() {
  const opts = parseTriggerArgs();
  if (opts.list) {
    console.log('Danh sách kịch bản giả lập sự cố (npm run demo:spike -- <kịch bản>):\n');
    for (const sc of Object.values(DEMO_SCENARIOS)) {
      console.log(`  - ${sc.name.padEnd(11)} : ${sc.label} | ${sc.description}`);
    }
    console.log('\nVí dụ: npm run demo:spike -- fire --zone z3 --ticks 3');
    return;
  }

  if (opts.clear) {
    const removed = clearSpikeTrigger();
    console.log(removed ? '[DemoSpike] Đã hủy trạng thái giả lập sự cố.' : '[DemoSpike] Không có giả lập nào đang kích hoạt.');
    return;
  }

  const trigger = writeSpikeTrigger(opts);
  const durationNote = trigger.untilResolved
    ? 'duy trì liên tục cho đến khi xử lý sự cố trên Web'
    : `giữ ${trigger.remainingTicks} ticks`;
  console.log(
    `[DemoSpike] Đã kích hoạt "${trigger.label}" (${trigger.scenario}) tại ${trigger.buildingId} / zone ${trigger.zoneId} ` +
    `(${trigger.multiplier}x kWh, +${trigger.tempDelta}°C, ${durationNote}).`
  );
  console.log(`[DemoSpike] Tín hiệu gửi tới Simulator qua: ${getTriggerFilePath()}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`[DemoSpike] Lỗi: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { parseTriggerArgs };
