'use strict';

const path = require('path');

function isWindowsPath(p) {
  return /^[a-zA-Z]:[\\/]/.test(String(p || '').trim());
}

function normalizePathForOs(rawPath, winMode) {
  const clean = String(rawPath || '').trim();
  if (!clean) return '';
  if (winMode) {
    return path.win32.normalize(clean.replace(/\//g, '\\')).replace(/\\+$/, '') || clean.slice(0, 3);
  }
  const norm = path.posix.normalize(clean.replace(/\\/g, '/'));
  return norm.length > 1 ? norm.replace(/\/+$/, '') : norm;
}

/**
 * Strictly verify that `candidatePath` resides inside `workspaceRoot` (or equals it if allowRoot=true).
 * Prevents `..` traversal, prefix spoofing (`/Download` vs `/Download2`), and drive escapes.
 */
function resolveInsideWorkspace(workspaceRoot, candidatePath, { allowRoot = true } = {}) {
  const rootRaw = String(workspaceRoot || '').trim();
  if (!rootRaw) {
    const err = new Error('Extended Agent chưa khai báo thư mục Workspace hợp lệ.');
    err.statusCode = 403;
    throw err;
  }

  const winMode = isWindowsPath(rootRaw);
  const pathApi = winMode ? path.win32 : path.posix;
  const sep = winMode ? '\\' : '/';
  const normRoot = normalizePathForOs(rootRaw, winMode);

  const rawTarget = String(candidatePath || '').trim();
  let joined;
  if (!rawTarget) {
    joined = normRoot;
  } else if (winMode ? path.win32.isAbsolute(rawTarget) : rawTarget.startsWith('/')) {
    joined = rawTarget;
  } else {
    joined = pathApi.join(normRoot, rawTarget);
  }

  const normTarget = normalizePathForOs(joined, winMode);
  const cmpRoot = winMode ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = winMode ? normTarget.toLowerCase() : normTarget;

  const isExactRoot = cmpTarget === cmpRoot;
  const rootPrefix = cmpRoot.endsWith(sep) ? cmpRoot : cmpRoot + sep;
  const isChild = cmpTarget.startsWith(rootPrefix);

  if (!isExactRoot && !isChild) {
    const err = new Error(`Truy cập bị từ chối: Đường dẫn nằm ngoài phạm vi Workspace cho phép (${normRoot}).`);
    err.statusCode = 403;
    throw err;
  }

  if (isExactRoot && !allowRoot) {
    const err = new Error(`Không được phép thực hiện thao tác này lên chính thư mục gốc Workspace (${normRoot}).`);
    err.statusCode = 403;
    throw err;
  }

  return normTarget;
}

/**
 * Validate and normalize path parameters for any Extended Agent RPC method before forwarding to Device B.
 */
function sanitizeExtendedRpcParams(workspaceRoot, method, rawParams = {}) {
  const params = rawParams && typeof rawParams === 'object' ? { ...rawParams } : {};
  const m = String(method || '').trim();

  if (m === 'list_files') {
    params.path = resolveInsideWorkspace(workspaceRoot, params.path || '', { allowRoot: true });
  } else if (m === 'read_file_preview' || m === 'write_file_content' || m === 'download_file' || m === 'read_file_chunk') {
    if (!params.path) {
      const err = new Error('Thiếu tham số path.');
      err.statusCode = 400;
      throw err;
    }
    params.path = resolveInsideWorkspace(workspaceRoot, params.path, { allowRoot: false });
  } else if (m === 'delete_path') {
    if (!params.path) {
      const err = new Error('Thiếu tham số path.');
      err.statusCode = 400;
      throw err;
    }
    params.path = resolveInsideWorkspace(workspaceRoot, params.path, { allowRoot: false });
  } else if (m === 'create_file' || m === 'mkdir_path') {
    params.dir = resolveInsideWorkspace(workspaceRoot, params.dir || '', { allowRoot: true });
    const cleanName = String(params.name || '').trim();
    if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName.includes('/') || cleanName.includes('\\')) {
      const err = new Error('Tên file/thư mục không hợp lệ (không được chứa / hoặc ..).');
      err.statusCode = 400;
      throw err;
    }
    params.name = cleanName;
  } else if (m === 'rename_path') {
    if (!params.oldPath || !params.newPath) {
      const err = new Error('Thiếu tham số oldPath hoặc newPath.');
      err.statusCode = 400;
      throw err;
    }
    params.oldPath = resolveInsideWorkspace(workspaceRoot, params.oldPath, { allowRoot: false });
    params.newPath = resolveInsideWorkspace(workspaceRoot, params.newPath, { allowRoot: false });
  } else if (m === 'search_files') {
    params.dir = resolveInsideWorkspace(workspaceRoot, params.dir || '', { allowRoot: true });
  } else if (m === 'upload_file' || m === 'upload_file_chunk') {
    params.targetDir = resolveInsideWorkspace(workspaceRoot, params.targetDir || params.dir || '', { allowRoot: true });
    if (params.filename !== undefined) {
      const cleanFile = path.posix.basename(String(params.filename || '').replace(/\\/g, '/')).trim();
      if (!cleanFile || cleanFile === '.' || cleanFile === '..') {
        const err = new Error('Tên file upload không hợp lệ.');
        err.statusCode = 400;
        throw err;
      }
      params.filename = cleanFile;
    }
  } else if (m === 'camera_capture' || m === 'browser_screenshot') {
    params.dir = resolveInsideWorkspace(workspaceRoot, params.dir || '', { allowRoot: true });
  } else if (m === 'exec_shell') {
    params.cwd = resolveInsideWorkspace(workspaceRoot, params.cwd || '', { allowRoot: true });
  }

  return params;
}

/**
 * Filter system info & directory listing responses from an Extended Agent so no parent/out-of-workspace links leak.
 */
function clampExtendedResponse(workspaceRoot, method, data) {
  if (!data || typeof data !== 'object' || !workspaceRoot) return data;
  const winMode = isWindowsPath(workspaceRoot);
  const normRoot = normalizePathForOs(workspaceRoot, winMode);

  if (method === 'list_files') {
    try {
      resolveInsideWorkspace(normRoot, data.parent, { allowRoot: true });
    } catch {
      return { ...data, parent: normRoot };
    }
    return data;
  }

  if (method === 'get_system_info' && Array.isArray(data.workspaces)) {
    const safeWs = data.workspaces.filter((w) => {
      try {
        resolveInsideWorkspace(normRoot, w?.path, { allowRoot: true });
        return true;
      } catch {
        return false;
      }
    });
    return {
      ...data,
      defaultCwd: normRoot,
      workspaces: safeWs.length ? safeWs : [{ name: 'Workspace', path: normRoot }],
    };
  }

  return data;
}

module.exports = {
  resolveInsideWorkspace,
  sanitizeExtendedRpcParams,
  clampExtendedResponse,
};
