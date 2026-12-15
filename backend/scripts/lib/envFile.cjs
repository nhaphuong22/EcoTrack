const fs = require('fs');

/**
 * Insert or update KEY=VALUE entries in existing .env files (or a required primary file).
 */
function upsertEnvVars(filePaths, entries, { createPrimary = true } = {}) {
  filePaths.forEach((filePath, index) => {
    const exists = fs.existsSync(filePath);
    if (!exists && !(index === 0 && createPrimary)) return;

    let content = exists ? fs.readFileSync(filePath, 'utf8') : '';
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined || value === null) continue;
      const linePattern = new RegExp(`^${key}=.*$`, 'm');
      const assignment = `${key}=${value}`;
      if (linePattern.test(content)) {
        content = content.replace(linePattern, assignment);
      } else {
        const separator = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
        content = `${content}${separator}${assignment}\n`;
      }
    }
    fs.writeFileSync(filePath, content, { mode: 0o600 });
  });
}

module.exports = { upsertEnvVars };
