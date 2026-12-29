'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const config = require('./config');
const agentKeyStore = require('./agentKeyStore');
const agentHub = require('./agentHub');
const bridgeService = require('./bridgeService');
const workspaceJail = require('./workspaceJail');

const MCP_PROTOCOL_VERSION = '2025-03-26';
const LOCAL_SECRET_FILE = path.join(config.dataDir, 'local_mcp_secret');

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

let cachedLocalSecret = '';

function getOrCreateLocalMcpSecret() {
  if (cachedLocalSecret) return cachedLocalSecret;
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o750 });
  if (fs.existsSync(LOCAL_SECRET_FILE)) {
    const existing = fs.readFileSync(LOCAL_SECRET_FILE, 'utf8').trim();
    if (existing.length >= 32) {
      cachedLocalSecret = existing;
      return cachedLocalSecret;
    }
  }
  const secret = `lmcp_${crypto.randomBytes(24).toString('hex')}`;
  fs.writeFileSync(LOCAL_SECRET_FILE, secret + '\n', { mode: 0o600 });
  cachedLocalSecret = secret;
  return cachedLocalSecret;
}

function isLoopbackReq(req) {
  const ip = String(req.socket?.remoteAddress || req.ip || '').trim();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function timingSafeStrEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function authenticateMcpRequest(req) {
  const localHdr = String(req.headers['x-local-mcp-token'] || '').trim();
  if (localHdr && isLoopbackReq(req)) {
    const expected = getOrCreateLocalMcpSecret();
    if (timingSafeStrEq(localHdr, expected)) {
      return {
        ok: true,
        parentAgentId: 'local',
        allowAdminLocal: true,
        ownerUserId: null,
        ownerUsername: null,
      };
    }
    return { ok: false, status: 401, error: 'Invalid X-Local-Mcp-Token' };
  }

  let key = String(req.headers['x-agent-key'] || '').trim();
  if (!key) {
    const authHdr = String(req.headers.authorization || '').trim();
    if (authHdr.startsWith('Bearer agyk_')) {
      key = authHdr.slice(7).trim();
    }
  }
  if (!key) {
    return { ok: false, status: 401, error: 'Missing X-Agent-Key or X-Local-Mcp-Token header' };
  }

  const keyRec = agentKeyStore.lookupPlainKey(key);
  if (!keyRec) {
    return { ok: false, status: 401, error: 'Invalid or revoked Agent Key' };
  }
  if (!config.allowRemoteUsers && keyRec.ownerRole !== 'admin') {
    return { ok: false, status: 403, error: 'Admin-only mode enabled' };
  }

  return {
    ok: true,
    parentAgentId: `remote:${keyRec.id}`,
    allowAdminLocal: false,
    ownerUserId: keyRec.ownerUserId,
    ownerUsername: keyRec.ownerUsername,
  };
}

function resolveExtendedTarget(authCtx) {
  const override = bridgeService.getActiveExtendedContext(authCtx.parentAgentId);
  if (override && override.disabled) {
    return null;
  }
  if (override && override.extendedAgentId) {
    const ag = agentHub.getConnectedAgentById(override.extendedAgentId);
    if (ag) {
      const ownerOk = authCtx.allowAdminLocal
        ? ag.ownerRole === 'admin'
        : ag.ownerUserId === authCtx.ownerUserId || ag.ownerUsername === authCtx.ownerUsername;
      if (ownerOk) {
        return {
          agent: ag,
          workspaceCwd: override.extendedCwd || ag.defaultCwd || '',
        };
      }
    }
  }

  const ag = agentHub.findExtendedAgentForMcp(authCtx);
  if (!ag) return null;
  return {
    agent: ag,
    workspaceCwd: ag.defaultCwd || '',
  };
}

const TOOL_DEFINITIONS = [
  {
    name: 'extended_status',
    description:
      'Get live status, device model, OS, battery, active workspace directory, and capabilities of the Extended Device (Android phone or Device B) currently attached to this Agent.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'extended_list_files',
    description:
      'List files and directories inside the configured Workspace (and its subdirectories only) on the attached Extended Device (Android/PC B). Defaults to the active workspace directory if path is omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path on Extended Device B (optional, defaults to active workspace).' },
      },
    },
  },
  {
    name: 'extended_read_file',
    description:
      'Read a file strictly inside the configured Workspace (or its subdirectories) on the attached Extended Device (Android/PC B). For image files (PNG/JPG/WEBP/GIF <= 4MB), returns the image directly for visual inspection; otherwise returns UTF-8 text.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path on Extended Device B.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'extended_write_file',
    description: 'Write or create a UTF-8 text file strictly inside the configured Workspace (or its subdirectories) on the attached Extended Device (Android/PC B).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target file path on Extended Device B.' },
        content: { type: 'string', description: 'Full UTF-8 text content to write.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'extended_file_ops',
    description: 'Perform file/folder operations strictly inside the configured Workspace (and its subdirectories) on the attached Extended Device B: mkdir, rename, delete, or search.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['mkdir', 'rename', 'delete', 'search'], description: 'Operation to perform.' },
        dir: { type: 'string', description: 'Base directory (for mkdir or search; defaults to active workspace).' },
        name: { type: 'string', description: 'New folder name (for mkdir).' },
        oldPath: { type: 'string', description: 'Existing path (for rename).' },
        newPath: { type: 'string', description: 'Destination path (for rename).' },
        path: { type: 'string', description: 'Target path to delete (for delete).' },
        query: { type: 'string', description: 'Filename search query (for search).' },
      },
      required: ['action'],
    },
  },
  {
    name: 'extended_camera_capture',
    description:
      'List cameras (with all hardware-supported resolutions, megapixels, flash & low/medium/high/max presets) or capture a photo on the attached Extended Device (Android phone / PC B) at any supported quality/resolution. Saves the full-resolution JPEG inside Workspace and returns an inline image for visual inspection.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['capture', 'list'], description: 'Use "list" first to inspect hardware-supported resolutions/presets, or "capture" to take a photo (default: capture).' },
        facing: { type: 'string', enum: ['back', 'front'], description: 'Camera lens facing (default: back).' },
        cameraId: { type: 'string', description: 'Optional exact cameraId returned by action="list".' },
        quality: {
          type: 'string',
          description: 'Resolution preset ("low" | "medium" | "high" | "max") or exact "WxH" resolution supported by device (e.g. "1920x1080", "4032x3024"). Default: "medium".',
        },
        width: { type: 'number', description: 'Optional target pixel width (picks closest hardware-supported resolution).' },
        height: { type: 'number', description: 'Optional target pixel height (picks closest hardware-supported resolution).' },
        jpegQuality: { type: 'number', description: 'JPEG compression quality 10..100 (default: 75 for low, 88 for medium, 93 for high, 98 for max).' },
        flash: { type: 'string', enum: ['off', 'auto', 'on'], description: 'Flash mode if supported by camera (default: off).' },
        dir: { type: 'string', description: 'Directory inside Workspace to save photo into (optional, defaults to active workspace).' },
      },
    },
  },
  {
    name: 'extended_browser',
    description:
      'Browse the web on the attached Extended Device (Android Chrome / Chromium WebView or PC B Chrome/Edge): detect installed browsers (list_browsers), open URLs in Google Chrome (open with engine="chrome"), navigate & read JS-rendered pages (navigate, get_content), interact with page elements (click, type, scroll, back, forward, reload), execute JavaScript (eval), capture screenshots (screenshot), or perform fast HTTP requests (fetch). Works in background via offscreen Chromium WebView on Android.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list_browsers', 'open', 'navigate', 'get_content', 'click', 'type', 'scroll', 'back', 'forward', 'reload', 'eval', 'screenshot', 'fetch'],
          description: 'Browser action to perform on Device B.',
        },
        engine: {
          type: 'string',
          enum: ['auto', 'chrome', 'webview', 'system'],
          description: 'Browser engine: "chrome" opens real Google Chrome app on Android/PC; "webview" uses built-in Chromium WebView for full DOM/JS/click/screenshot automation (default: auto).',
        },
        url: { type: 'string', description: 'Target http(s) URL (for open, navigate, fetch, or optional for screenshot/get_content).' },
        selector: { type: 'string', description: 'CSS selector for click or type actions.' },
        text: { type: 'string', description: 'Visible button/link text (for click) or text to input (for type).' },
        submit: { type: 'boolean', description: 'Whether to submit the form after typing (for type).' },
        direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'], description: 'Scroll direction (for scroll).' },
        amount: { type: 'number', description: 'Pixels to scroll (for scroll, default: 700).' },
        waitMs: { type: 'number', description: 'Extra milliseconds to wait after page load for SPA JS hydration (for navigate, default: 900).' },
        maxChars: { type: 'number', description: 'Max extracted text characters (for navigate/get_content, default: 20000).' },
        method: { type: 'string', description: 'HTTP method for fetch (default: GET).' },
        headers: { type: 'object', description: 'Optional HTTP headers for fetch.' },
        body: { type: 'string', description: 'Optional request body for fetch.' },
        script: { type: 'string', description: 'JavaScript code to run in WebView (for eval).' },
        dir: { type: 'string', description: 'Directory inside Workspace to save screenshot into (optional).' },
      },
      required: ['action'],
    },
  },
  {
    name: 'extended_usb_otg',
    description:
      'Inspect and interact with USB OTG / Serial devices plugged into the attached Extended Device (Android USB OTG Host or PC B serial port): list devices, request Android USB permission, or send/receive text/hex data.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'request_permission', 'send'], description: 'USB OTG action.' },
        deviceName: { type: 'string', description: 'USB device path or COM port name (optional; defaults to first connected device).' },
        dataText: { type: 'string', description: 'UTF-8 text payload to transmit (for send).' },
        dataHex: { type: 'string', description: 'Hex-encoded bytes to transmit, e.g. "01020a" (for send).' },
        readTimeoutMs: { type: 'number', description: 'Read timeout in milliseconds (default: 1500).' },
        baudRate: { type: 'number', description: 'Baud rate for desktop serial ports (default: 115200).' },
      },
      required: ['action'],
    },
  },
  {
    name: 'extended_shell',
    description:
      'Execute a shell command on the attached Extended Device (Android /system/bin/sh or PC B PowerShell/cmd/bash) inside its configured Workspace. Supports stdin piping, custom timeout (5-120s), shell selection, and environment variables.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to execute.' },
        cwd: { type: 'string', description: 'Working directory strictly inside Workspace on Extended Device B (optional, defaults to active workspace).' },
        stdin: { type: 'string', description: 'Optional text to pipe into process standard input.' },
        timeoutSec: { type: 'number', description: 'Command timeout in seconds (5..120, default: 45).' },
        shell: { type: 'string', enum: ['auto', 'sh', 'bash', 'powershell', 'cmd'], description: 'Preferred shell executable (default: auto).' },
        env: { type: 'object', description: 'Optional key-value map of extra environment variables.' },
      },
      required: ['command'],
    },
  },
];

async function executeToolCall(authCtx, toolName, args = {}) {
  const target = resolveExtendedTarget(authCtx);
  if (!target) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `Không có Extended Agent (Android / PC B) nào đang online gắn với Agent này (${authCtx.parentAgentId}). Hãy mở app MyAI Extended trên điện thoại/PC B và kết nối vào Agent này.`,
        },
      ],
    };
  }

  const { agent, workspaceCwd } = target;
  const aid = agent.agentId;
  // Authoritative jail root is ALWAYS the Extended Device's configured defaultCwd!
  const jailRoot = String(agent.defaultCwd || workspaceCwd || '').trim();
  let effectiveCwd = jailRoot;
  if (workspaceCwd && jailRoot) {
    try {
      effectiveCwd = workspaceJail.resolveInsideWorkspace(jailRoot, workspaceCwd, { allowRoot: true });
    } catch {
      effectiveCwd = jailRoot;
    }
  }
  const callJailedRpc = async (method, rawParams = {}, timeoutMs = 25000) => {
    const safeParams = workspaceJail.sanitizeExtendedRpcParams(jailRoot, method, rawParams);
    const res = await agentHub.callRpc(aid, method, safeParams, timeoutMs);
    return workspaceJail.clampExtendedResponse(jailRoot, method, res);
  };
  const record = (action, msg) => {
    agentHub.recordEvent({
      level: 'info',
      agentId: aid,
      agentName: agent.name,
      ownerUserId: agent.ownerUserId,
      ownerUsername: agent.ownerUsername,
      action: `mcp_${action}`,
      message: msg,
    });
  };

  try {
    if (toolName === 'extended_status') {
      const info = await callJailedRpc('get_system_info', {}, 20000);
      return {
        isError: false,
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                connected: true,
                agentId: aid,
                name: agent.name,
                platform: agent.platform,
                agentVersion: agent.agentVersion,
                buildCommit: agent.buildCommit,
                parentAgentId: agent.parentAgentId,
                workspaceRoot: jailRoot,
                activeWorkspace: effectiveCwd,
                capabilities: agent.capabilities,
                systemInfo: info,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (toolName === 'extended_list_files') {
      const dir = String(args.path || effectiveCwd || '').trim();
      const data = await callJailedRpc('list_files', { path: dir }, 20000);
      record('list_files', `MCP list_files ${data.path || '(workspace)'}`);
      return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    if (toolName === 'extended_read_file') {
      const fp = workspaceJail.resolveInsideWorkspace(jailRoot, String(args.path || '').trim(), { allowRoot: false });
      const ext = path.extname(fp).toLowerCase();
      const imgMime = IMAGE_MIME_BY_EXT[ext];
      if (imgMime) {
        // Pull binary image in chunks (up to 4MB) and return native MCP image content!
        const chunks = [];
        let offset = 0;
        let totalSize = 0;
        while (offset < 4 * 1024 * 1024) {
          const part = await callJailedRpc('read_file_chunk', { path: fp, offset, length: 1024 * 1024 }, 25000);
          totalSize = Number(part.totalSize || 0);
          if (totalSize > 4 * 1024 * 1024) {
            throw new Error(`Ảnh quá lớn để trả trực tiếp qua MCP (${(totalSize / 1048576).toFixed(1)}MB > 4MB).`);
          }
          const buf = Buffer.from(String(part.dataBase64 || ''), 'base64');
          if (buf.length > 0) chunks.push(buf);
          offset += buf.length;
          if (part.eof || buf.length === 0) break;
        }
        const fullBuf = Buffer.concat(chunks);
        record('read_file', `MCP read image ${path.basename(fp)} (${fullBuf.length}B)`);
        return {
          isError: false,
          content: [
            { type: 'text', text: `Image loaded from Extended Device "${agent.name}": ${fp} (${fullBuf.length} bytes)` },
            { type: 'image', data: fullBuf.toString('base64'), mimeType: imgMime },
          ],
        };
      }

      const data = await callJailedRpc('read_file_preview', { path: fp }, 20000);
      record('read_file', `MCP read_file ${path.basename(fp)}`);
      return {
        isError: false,
        content: [
          {
            type: 'text',
            text: `File: ${data.path} (${data.size} bytes${data.truncated ? ', truncated' : ''})\n---\n${data.content || ''}`,
          },
        ],
      };
    }

    if (toolName === 'extended_write_file') {
      const fp = workspaceJail.resolveInsideWorkspace(jailRoot, String(args.path || '').trim(), { allowRoot: false });
      const data = await callJailedRpc('write_file_content', { path: fp, content: String(args.content ?? '') }, 25000);
      record('write_file', `MCP write_file ${path.basename(fp)}`);
      return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    if (toolName === 'extended_file_ops') {
      const action = String(args.action || '').trim();
      let data;
      if (action === 'mkdir') {
        data = await callJailedRpc('mkdir_path', { dir: args.dir || effectiveCwd, name: args.name }, 20000);
      } else if (action === 'rename') {
        data = await callJailedRpc('rename_path', { oldPath: args.oldPath, newPath: args.newPath }, 20000);
      } else if (action === 'delete') {
        data = await callJailedRpc('delete_path', { path: args.path }, 20000);
      } else if (action === 'search') {
        data = await callJailedRpc('search_files', { dir: args.dir || effectiveCwd, q: args.query || '' }, 25000);
      } else {
        throw new Error(`action không hợp lệ: ${action}`);
      }
      record(`file_${action}`, `MCP file_ops ${action}`);
      return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    if (toolName === 'extended_camera_capture') {
      const action = String(args.action || 'capture').trim();
      if (action === 'list') {
        const data = await callJailedRpc('camera_list', {}, 20000);
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      const facing = args.facing === 'front' ? 'front' : 'back';
      const camParams = {
        facing,
        dir: args.dir || effectiveCwd,
        quality: args.quality || 'medium',
      };
      if (args.cameraId) camParams.cameraId = String(args.cameraId);
      if (typeof args.width === 'number' && args.width > 0) camParams.width = Math.round(args.width);
      if (typeof args.height === 'number' && args.height > 0) camParams.height = Math.round(args.height);
      if (typeof args.jpegQuality === 'number') camParams.jpegQuality = Math.round(args.jpegQuality);
      if (args.flash) camParams.flash = String(args.flash);

      const data = await callJailedRpc('camera_capture', camParams, 60000);
      record(
        'camera_capture',
        `MCP camera_capture (${facing}, ${data.width || '?'}x${data.height || '?'}, Q${data.jpegQuality || '?'}) -> ${data.filename || data.path}`
      );
      const mpInfo = data.megapixels ? ` • ${data.megapixels}MP` : '';
      const downNote = data.previewDownscaled ? ' (preview rút gọn, file gốc độ phân giải đầy đủ đã lưu trong Workspace)' : '';
      const content = [
        {
          type: 'text',
          text: `Đã chụp ảnh từ camera ${facing} trên "${agent.name}": ${data.path} (${data.size} bytes, ${data.width || '?'}x${data.height || '?'}${mpInfo}, JPEG Q${data.jpegQuality || '?'})${downNote}`,
        },
      ];
      if (data.previewBase64) {
        content.push({
          type: 'image',
          data: String(data.previewBase64),
          mimeType: String(data.mimeType || 'image/jpeg'),
        });
      }
      return { isError: false, content };
    }

    if (toolName === 'extended_browser') {
      const action = String(args.action || '').trim();
      if (action === 'list_browsers') {
        const data = await callJailedRpc('browser_list', {}, 20000);
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (action === 'open') {
        const data = await callJailedRpc('browser_open', { url: args.url, engine: args.engine || 'auto' }, 20000);
        record('browser_open', `MCP browser_open (${args.engine || 'auto'}) ${args.url}`);
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (action === 'navigate') {
        const data = await callJailedRpc(
          'browser_navigate',
          {
            url: args.url,
            engine: args.engine || 'webview',
            waitMs: args.waitMs,
            maxChars: args.maxChars,
          },
          45000
        );
        record('browser_navigate', `MCP browser_navigate ${args.url}`);
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (action === 'get_content') {
        const data = await callJailedRpc(
          'browser_get_content',
          { url: args.url || '', maxChars: args.maxChars },
          30000
        );
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (['click', 'type', 'scroll', 'back', 'forward', 'reload'].includes(action)) {
        const data = await callJailedRpc(
          'browser_action',
          {
            op: action,
            selector: args.selector || '',
            text: args.text || '',
            submit: Boolean(args.submit),
            direction: args.direction || 'down',
            amount: args.amount || 700,
          },
          30000
        );
        record(`browser_${action}`, `MCP browser ${action}`);
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (action === 'fetch') {
        const data = await callJailedRpc(
          'browser_fetch',
          { url: args.url, method: args.method || 'GET', headers: args.headers, body: args.body },
          35000
        );
        record('browser_fetch', `MCP browser_fetch ${args.url}`);
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (action === 'eval') {
        const data = await callJailedRpc('browser_eval', { script: args.script || '' }, 25000);
        record('browser_eval', 'MCP browser_eval');
        return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
      if (action === 'screenshot') {
        const data = await callJailedRpc('browser_screenshot', { url: args.url || '', dir: args.dir || effectiveCwd }, 45000);
        record('browser_screenshot', `MCP browser_screenshot -> ${data.path}`);
        const content = [{ type: 'text', text: `WebView screenshot saved on "${agent.name}": ${data.path} (${data.size} bytes)` }];
        if (data.previewBase64) {
          content.push({ type: 'image', data: String(data.previewBase64), mimeType: String(data.mimeType || 'image/png') });
        }
        return { isError: false, content };
      }
      throw new Error(`action không hợp lệ: ${action}`);
    }

    if (toolName === 'extended_usb_otg') {
      const action = String(args.action || 'list').trim();
      let data;
      if (action === 'list') {
        data = await callJailedRpc('usb_otg_list', {}, 20000);
      } else if (action === 'request_permission') {
        data = await callJailedRpc('usb_otg_request_permission', { deviceName: args.deviceName || '' }, 20000);
      } else if (action === 'send') {
        data = await callJailedRpc(
          'usb_otg_send',
          {
            deviceName: args.deviceName || '',
            dataText: args.dataText,
            dataHex: args.dataHex,
            readTimeoutMs: args.readTimeoutMs || 1500,
            baudRate: args.baudRate || 115200,
          },
          30000
        );
      } else {
        throw new Error(`action không hợp lệ: ${action}`);
      }
      record(`usb_otg_${action}`, `MCP usb_otg ${action}`);
      return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    if (toolName === 'extended_shell') {
      const cmd = String(args.command || '').trim();
      if (!cmd) throw new Error('Thiếu tham số command.');
      const timeoutSec = Math.min(120, Math.max(5, Number(args.timeoutSec || 45)));
      const shellParams = {
        command: cmd,
        cwd: args.cwd || effectiveCwd,
        timeoutSec,
        shell: args.shell || 'auto',
      };
      if (typeof args.stdin === 'string') shellParams.stdin = args.stdin;
      if (args.env && typeof args.env === 'object') shellParams.env = args.env;
      const data = await callJailedRpc('exec_shell', shellParams, (timeoutSec + 12) * 1000);
      record('shell', `MCP shell: ${cmd.slice(0, 60)}`);
      return { isError: false, content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown MCP tool: ${toolName}` }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Lỗi thực thi ${toolName} trên "${agent.name}": ${err.message}` }],
    };
  }
}

async function handleJsonRpcMessage(authCtx, msg) {
  if (!msg || typeof msg !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'myai-extended',
          version: '1.6.0',
        },
      },
    };
  }
  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }
  if (method === 'tools/list') {
    // Dynamically expose tools ONLY while an Extended Agent B is online & active for this Agent A
    const target = resolveExtendedTarget(authCtx);
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: target ? TOOL_DEFINITIONS : [],
      },
    };
  }
  if (method === 'tools/call') {
    const toolName = String(params?.name || '').trim();
    const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    const result = await executeToolCall(authCtx, toolName, toolArgs);
    return {
      jsonrpc: '2.0',
      id,
      result,
    };
  }

  if (isNotification) return null;
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

const DISABLE_DEBOUNCE_MS = 15000;
const pendingDisableTimers = new Map();
let localMcpAdded = false;
let lastLocalMcpEnabled = null;

function runAgyMcpCmd(args, label) {
  try {
    execFile(config.agyBin, ['mcp', ...args], { timeout: 15000 }, (err, _stdout, stderr) => {
      if (err) {
        console.warn(`[myai] agy mcp ${label} warning:`, stderr?.trim() || err.message);
      } else {
        console.log(`[myai] agy mcp ${label} OK`);
      }
    });
  } catch (err) {
    console.warn(`[myai] agy mcp ${label} error:`, err.message);
  }
}

function applyLocalAgyMcpState(enabled) {
  const secret = getOrCreateLocalMcpSecret();
  const mcpUrl = `http://${config.host}:${config.port}/api/mcp/extended`;
  const want = Boolean(enabled);
  if (localMcpAdded && lastLocalMcpEnabled === want) return;
  lastLocalMcpEnabled = want;

  if (!localMcpAdded) {
    localMcpAdded = true;
    try {
      execFile(
        config.agyBin,
        ['mcp', 'add', '--type', 'http', '--header', `X-Local-Mcp-Token: ${secret}`, 'myai-extended', mcpUrl],
        { timeout: 15000 },
        () => {
          runAgyMcpCmd([want ? 'enable' : 'disable', 'myai-extended'], want ? 'enable' : 'disable');
        }
      );
    } catch {
      // ignore
    }
    return;
  }

  runAgyMcpCmd([want ? 'enable' : 'disable', 'myai-extended'], want ? 'enable' : 'disable');
}

function syncMcpForParentAgent(parentAgentId, enabled, { immediate = false } = {}) {
  const pid = String(parentAgentId || '').trim();
  if (!pid) return;

  const existingTimer = pendingDisableTimers.get(pid);
  if (existingTimer) {
    clearTimeout(existingTimer);
    pendingDisableTimers.delete(pid);
  }

  const applyNow = (flag) => {
    if (pid === 'local') {
      applyLocalAgyMcpState(flag);
    } else {
      agentHub.sendControlMessage(pid, { type: 'mcp_sync', enabled: Boolean(flag) });
    }
  };

  if (enabled || immediate) {
    applyNow(enabled);
    return;
  }

  // Wait 15s before disabling so brief Wi-Fi/4G blips on Android don't churn agy mcp_config.json
  const timer = setTimeout(() => {
    pendingDisableTimers.delete(pid);
    applyNow(false);
  }, DISABLE_DEBOUNCE_MS);
  timer.unref?.();
  pendingDisableTimers.set(pid, timer);
}

function attachMcpRoutes(app) {
  // Ensure local secret exists; start disabled until an Extended Agent connects (avoids stale tools when offline)
  getOrCreateLocalMcpSecret();
  applyLocalAgyMcpState(false);

  app.post('/api/mcp/extended', async (req, res) => {
    const authCtx = authenticateMcpRequest(req);
    if (!authCtx.ok) {
      return res.status(authCtx.status || 401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: authCtx.error },
      });
    }

    const body = req.body;
    const sessionId = String(req.headers['mcp-session-id'] || crypto.randomUUID());
    res.setHeader('Mcp-Session-Id', sessionId);

    if (Array.isArray(body)) {
      const responses = [];
      for (const item of body) {
        const out = await handleJsonRpcMessage(authCtx, item);
        if (out) responses.push(out);
      }
      if (!responses.length) return res.status(202).end();
      return res.status(200).json(responses);
    }

    const out = await handleJsonRpcMessage(authCtx, body);
    if (!out) return res.status(202).end();
    return res.status(200).json(out);
  });

  app.get('/api/mcp/extended', (req, res) => {
    const authCtx = authenticateMcpRequest(req);
    if (!authCtx.ok) return res.status(authCtx.status || 401).json({ error: authCtx.error });
    // Streamable HTTP spec allows 405 if server doesn't open server-initiated GET SSE streams
    return res.status(405).set('Allow', 'POST, DELETE').json({ error: 'Use POST for Streamable HTTP MCP JSON-RPC requests.' });
  });

  app.delete('/api/mcp/extended', (req, res) => {
    return res.status(200).json({ ok: true });
  });
}

module.exports = {
  getOrCreateLocalMcpSecret,
  syncMcpForParentAgent,
  attachMcpRoutes,
  TOOL_DEFINITIONS,
};
