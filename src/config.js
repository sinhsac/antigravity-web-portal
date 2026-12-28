'use strict';

const path = require('path');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), override: true });

const rootDir = path.join(__dirname, '..');

const config = {
  port: Number(process.env.PORT || 3456),
  host: process.env.HOST || '127.0.0.1',
  nodeEnv: process.env.NODE_ENV || 'production',

  // hotrogiaiphapso.info Auth & Dynamic MongoDB API
  // Local server ('local' agent) is ALWAYS strictly admin-only.
  // Set ALLOW_REMOTE_USERS=true to let non-admin hotrogiaiphapso.info users log in and control ONLY their own paired PC agents.
  authApiBase: String(process.env.AUTH_API_BASE || 'https://hotrogiaiphapso.info').replace(/\/+$/, ''),
  adminOnly: true,
  allowRemoteUsers: String(process.env.ALLOW_REMOTE_USERS || 'false').toLowerCase() === 'true',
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
  agentKeysFile: path.join(rootDir, 'data', 'agent_keys.json'),

  // P2PSync local client settings
  p2psyncBin: process.env.P2PSYNC_BIN || '/usr/local/bin/p2psync',
  p2psyncDataDir: process.env.P2PSYNC_DATA_DIR || path.join(rootDir, 'data', 'p2psync'),
  p2psyncFoldersDir: process.env.P2PSYNC_FOLDERS_DIR || path.join(rootDir, 'data', 'p2psync-folders'),
  p2psyncDeviceName: process.env.P2PSYNC_DEVICE_NAME || `myai-${os.hostname()}`,
};

module.exports = config;
