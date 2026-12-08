'use strict';

const path = require('path');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const rootDir = path.join(__dirname, '..');

const config = {
  port: Number(process.env.PORT || 3456),
  host: process.env.HOST || '127.0.0.1',
  nodeEnv: process.env.NODE_ENV || 'production',

  // hotrogiaiphapso.info Auth & Dynamic MongoDB API (STRICT ADMIN-ONLY)
  authApiBase: String(process.env.AUTH_API_BASE || 'https://hotrogiaiphapso.info').replace(/\/+$/, ''),
  adminOnly: true,
  enableCloudSync: String(process.env.ENABLE_CLOUD_SYNC || 'true').toLowerCase() !== 'false',

  // AGY CLI settings
  agyBin: process.env.AGY_BIN || path.join(os.homedir(), '.local', 'bin', 'agy'),
  agyDataDir: process.env.AGY_DATA_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli'),
  defaultCwd: process.env.DEFAULT_CWD || '/var/www/html/sites/sunbabe/public_html',
  workspacesRoot: process.env.WORKSPACES_ROOT || '/var/www/html/sites/sunbabe/public_html',
  defaultModel: process.env.DEFAULT_MODEL || 'gemini-4-neon-high',
  defaultMode: process.env.DEFAULT_MODE || 'dangerously-skip-permissions',
  defaultEffort: process.env.DEFAULT_EFFORT || '',
  agyTurnTimeoutSec: Number(process.env.AGY_TURN_TIMEOUT_SEC || 0),
  shellTimeoutMs: Number(process.env.SHELL_TIMEOUT_MS || 60000),

  // Local storage
  dataDir: path.join(rootDir, 'data'),
  metaFile: path.join(rootDir, 'data', 'meta.json'),
};

module.exports = config;
