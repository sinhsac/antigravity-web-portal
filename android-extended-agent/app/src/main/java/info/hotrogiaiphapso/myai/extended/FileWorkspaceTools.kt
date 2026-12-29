package info.hotrogiaiphapso.myai.extended

import android.app.ActivityManager
import android.content.Context
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

class FileWorkspaceTools(private val context: Context) {

    private val tmpUploadsDir: File
        get() {
            val d = File(context.cacheDir, "tmp_uploads")
            if (!d.exists()) d.mkdirs()
            return d
        }

    private fun iso(ms: Long): String {
        val df = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        df.timeZone = TimeZone.getTimeZone("UTC")
        return df.format(Date(ms))
    }

    fun workspaceRoot(): File {
        val cfg = AgentConfig.load(context)
        val f = File(cfg.workspaceDir)
        if (!f.exists()) f.mkdirs()
        return if (f.exists() && f.isDirectory) f else File(AgentConfig.defaultWorkspaceDir(context))
    }

    /**
     * Strictly confine all paths to the configured workspaceRoot and its subdirectories.
     * Uses canonicalPath so `..` segments and symlinks escaping the workspace are always blocked.
     */
    fun resolveSafePath(raw: String?, allowRoot: Boolean = true): File {
        val root = workspaceRoot()
        val rootCanon = root.canonicalPath.trimEnd(File.separatorChar)
        val clean = raw?.trim().orEmpty()
        val candidate = if (clean.isEmpty()) {
            root
        } else {
            val f = File(clean)
            if (f.isAbsolute) f else File(root, clean)
        }
        val targetCanon = candidate.canonicalPath.trimEnd(File.separatorChar)
        val isRoot = targetCanon == rootCanon
        val isChild = targetCanon.startsWith("$rootCanon${File.separator}")
        if (!isRoot && !isChild) {
            throw SecurityException("Truy cập bị từ chối: Đường dẫn nằm ngoài phạm vi Workspace cho phép ($rootCanon).")
        }
        if (isRoot && !allowRoot) {
            throw SecurityException("Không được phép thao tác trực tiếp lên thư mục gốc Workspace ($rootCanon).")
        }
        return File(targetCanon)
    }

    fun getBatteryPercent(): Int? {
        return try {
            val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            val pct = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
            if (pct in 0..100) pct else null
        } catch (_: Throwable) {
            null
        }
    }

    fun getMemoryMetrics(): JSONObject {
        val obj = JSONObject()
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val mi = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(mi)
            val totalMB = mi.totalMem / (1024 * 1024)
            val availMB = mi.availMem / (1024 * 1024)
            val usedMB = (totalMB - availMB).coerceAtLeast(0)
            val pct = if (totalMB > 0) ((usedMB * 100) / totalMB).toInt() else 0
            obj.put("totalMB", totalMB)
            obj.put("usedMB", usedMB)
            obj.put("usedPercent", pct)
        } catch (_: Throwable) {
        }
        return obj
    }

    fun getSystemInfo(): JSONObject {
        val root = workspaceRoot()
        val rootCanon = root.canonicalPath.trimEnd(File.separatorChar)
        val workspaces = JSONArray()
        workspaces.put(JSONObject().put("name", "${root.name} (Workspace)").put("path", rootCanon))

        // Only expose direct subdirectories inside the configured Workspace root (never outside storage roots)
        root.listFiles()
            ?.filter { it.isDirectory && !it.name.startsWith(".") }
            ?.sortedBy { it.name.lowercase(Locale.US) }
            ?.take(30)
            ?.forEach { sub ->
                val subCanon = sub.canonicalPath.trimEnd(File.separatorChar)
                if (subCanon.startsWith("$rootCanon${File.separator}")) {
                    workspaces.put(JSONObject().put("name", sub.name).put("path", subCanon))
                }
            }

        val disk = JSONObject()
        try {
            val stat = StatFs(root.absolutePath)
            val totalGb = stat.totalBytes.toDouble() / (1024.0 * 1024.0 * 1024.0)
            val availGb = stat.availableBytes.toDouble() / (1024.0 * 1024.0 * 1024.0)
            val usedGb = (totalGb - availGb).coerceAtLeast(0.0)
            val pct = if (totalGb > 0) ((usedGb / totalGb) * 100.0).toInt() else 0
            disk.put("size", String.format(Locale.US, "%.1fG", totalGb))
            disk.put("used", String.format(Locale.US, "%.1fG", usedGb))
            disk.put("avail", String.format(Locale.US, "%.1fG", availGb))
            disk.put("usePercent", "${pct}%")
            disk.put("mount", root.absolutePath)
        } catch (_: Throwable) {
        }

        val caps = JSONArray()
            .put("files")
            .put("browser")
            .put("camera")
            .put("usb_otg")
            .put("shell")

        val info = JSONObject()
            .put("hostname", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            .put("platform", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            .put("user", "android")
            .put("agentType", "extended")
            .put("agentVersion", BuildConfig.AGENT_VERSION)
            .put("buildCommit", BuildConfig.BUILD_COMMIT)
            .put("capabilities", caps)
            .put("cpuCount", Runtime.getRuntime().availableProcessors())
            .put("defaultCwd", root.absolutePath)
            .put("workspaces", workspaces)
            .put("disk", disk)
            .put("memory", getMemoryMetrics())
            .put("pm2", JSONArray())

        getBatteryPercent()?.let { info.put("batteryPercent", it) }
        return info
    }

    fun listFiles(dirPath: String?): JSONObject {
        val root = workspaceRoot()
        val rootCanon = root.canonicalPath.trimEnd(File.separatorChar)
        val dir = resolveSafePath(dirPath, allowRoot = true)
        if (!dir.exists() || !dir.isDirectory) {
            throw IllegalArgumentException("Thư mục không tồn tại hoặc chưa được cấp quyền đọc: ${dir.absolutePath}")
        }
        val list = dir.listFiles()?.toList() ?: emptyList()
        val sorted = list.sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase(Locale.US) }))
        val arr = JSONArray()
        for (f in sorted.take(500)) {
            arr.put(
                JSONObject()
                    .put("name", f.name)
                    .put("path", f.absolutePath)
                    .put("isDir", f.isDirectory)
                    .put("size", if (f.isDirectory) 0L else f.length())
                    .put("mtime", iso(f.lastModified()))
            )
        }
        val dirCanon = dir.canonicalPath.trimEnd(File.separatorChar)
        val safeParent = if (dirCanon == rootCanon) {
            rootCanon
        } else {
            val p = dir.parentFile?.canonicalPath?.trimEnd(File.separatorChar) ?: rootCanon
            if (p == rootCanon || p.startsWith("$rootCanon${File.separator}")) p else rootCanon
        }
        return JSONObject()
            .put("path", dirCanon)
            .put("parent", safeParent)
            .put("entries", arr)
    }

    fun readFilePreview(filePath: String?): JSONObject {
        val f = resolveSafePath(filePath, allowRoot = false)
        if (!f.exists() || !f.isFile) throw IllegalArgumentException("File không tồn tại: ${f.absolutePath}")
        val maxBytes = 256 * 1024
        val len = f.length().coerceAtMost(maxBytes.toLong()).toInt()
        val buf = ByteArray(len)
        RandomAccessFile(f, "r").use { raf ->
            if (len > 0) raf.readFully(buf)
        }
        return JSONObject()
            .put("path", f.absolutePath)
            .put("size", f.length())
            .put("truncated", f.length() > maxBytes)
            .put("content", String(buf, Charsets.UTF_8))
    }

    fun writeFileContent(filePath: String?, content: String): JSONObject {
        val f = resolveSafePath(filePath, allowRoot = false)
        f.parentFile?.mkdirs()
        f.writeText(content, Charsets.UTF_8)
        AgentEventLog.log("info", "file_save", "Đã ghi file ${f.name} (${f.length()} bytes)")
        return JSONObject()
            .put("path", f.absolutePath)
            .put("size", f.length())
            .put("savedAt", iso(System.currentTimeMillis()))
    }

    fun createFile(dirPath: String?, name: String, content: String): JSONObject {
        val dir = resolveSafePath(dirPath, allowRoot = true)
        val clean = name.trim()
        if (clean.isEmpty() || clean == "." || clean == ".." || clean.contains('/') || clean.contains('\\')) {
            throw IllegalArgumentException("Tên file không hợp lệ.")
        }
        dir.mkdirs()
        val out = resolveSafePath(File(dir, clean).path, allowRoot = false)
        out.writeText(content, Charsets.UTF_8)
        return JSONObject().put("path", out.absolutePath).put("size", out.length())
    }

    fun mkdirPath(dirPath: String?, name: String): JSONObject {
        val dir = resolveSafePath(dirPath, allowRoot = true)
        val clean = name.trim()
        if (clean.isEmpty() || clean == "." || clean == ".." || clean.contains('/') || clean.contains('\\')) {
            throw IllegalArgumentException("Tên thư mục không hợp lệ.")
        }
        val out = resolveSafePath(File(dir, clean).path, allowRoot = false)
        if (!out.exists() && !out.mkdirs()) throw IllegalStateException("Không tạo được thư mục: ${out.absolutePath}")
        return JSONObject().put("path", out.absolutePath)
    }

    fun renamePath(oldPath: String?, newPath: String?): JSONObject {
        val src = resolveSafePath(oldPath, allowRoot = false)
        val dst = resolveSafePath(newPath, allowRoot = false)
        if (!src.exists()) throw IllegalArgumentException("Đường dẫn nguồn không tồn tại.")
        if (!src.renameTo(dst)) throw IllegalStateException("Không đổi tên được ${src.name}")
        return JSONObject().put("oldPath", src.absolutePath).put("newPath", dst.absolutePath)
    }

    fun deletePath(targetPath: String?): JSONObject {
        val t = resolveSafePath(targetPath, allowRoot = false)
        if (!t.exists()) throw IllegalArgumentException("Đường dẫn không tồn tại.")
        val ok = if (t.isDirectory) t.deleteRecursively() else t.delete()
        if (!ok) throw IllegalStateException("Không xóa được: ${t.absolutePath}")
        return JSONObject().put("deleted", true).put("path", t.absolutePath)
    }

    fun searchFiles(dirPath: String?, query: String): JSONObject {
        val wsCanon = workspaceRoot().canonicalPath.trimEnd(File.separatorChar)
        val root = resolveSafePath(dirPath, allowRoot = true)
        val q = query.trim().lowercase(Locale.US)
        val arr = JSONArray()
        if (q.isEmpty() || !root.isDirectory) {
            return JSONObject().put("root", root.absolutePath).put("query", q).put("results", arr).put("truncated", false)
        }
        val queue = ArrayDeque<Pair<File, Int>>()
        queue.add(root to 0)
        var scanned = 0
        while (queue.isNotEmpty() && arr.length() < 150 && scanned < 600) {
            val (cur, depth) = queue.removeFirst()
            scanned++
            val children = cur.listFiles() ?: continue
            for (c in children) {
                val cCanon = try { c.canonicalPath.trimEnd(File.separatorChar) } catch (_: Throwable) { continue }
                if (cCanon != wsCanon && !cCanon.startsWith("$wsCanon${File.separator}")) continue
                if (c.name.lowercase(Locale.US).contains(q)) {
                    val rel = c.absolutePath.removePrefix(root.absolutePath).trimStart('/')
                    arr.put(
                        JSONObject()
                            .put("name", c.name)
                            .put("path", c.absolutePath)
                            .put("relPath", rel)
                            .put("isDir", c.isDirectory)
                            .put("size", if (c.isDirectory) 0L else c.length())
                            .put("mtime", iso(c.lastModified()))
                    )
                    if (arr.length() >= 150) break
                }
                if (c.isDirectory && depth < 5 && !c.name.startsWith(".")) {
                    queue.add(c to (depth + 1))
                }
            }
        }
        return JSONObject()
            .put("root", root.absolutePath)
            .put("query", q)
            .put("results", arr)
            .put("truncated", arr.length() >= 150 || scanned >= 600)
    }

    fun uploadFile(targetDir: String?, filename: String, dataBase64: String): JSONObject {
        val cleanB64 = dataBase64.replace(Regex("^data:[^;]+;base64,"), "")
        val bytes = if (cleanB64.isEmpty()) ByteArray(0) else Base64.decode(cleanB64, Base64.DEFAULT)
        val safeName = File(filename.ifBlank { "upload.bin" }).name.replace(Regex("[^\\w.\\-() ]+"), "_").take(120)
        val dir = resolveSafePath(targetDir, allowRoot = true)
        dir.mkdirs()
        val out = resolveSafePath(File(dir, safeName).path, allowRoot = false)
        out.writeBytes(bytes)
        AgentEventLog.log("info", "file_upload", "Nhận file ${out.name} (${bytes.size} bytes)")
        return JSONObject()
            .put("path", out.absolutePath)
            .put("filename", safeName)
            .put("size", bytes.size)
            .put("savedAt", iso(System.currentTimeMillis()))
    }

    fun uploadFileChunk(params: JSONObject): JSONObject {
        val uid = params.optString("uploadId").replace(Regex("[^a-zA-Z0-9_-]"), "")
        val idx = params.optInt("chunkIndex", 0)
        val total = params.optInt("totalChunks", 1)
        val cleanB64 = params.optString("dataBase64").replace(Regex("^data:[^;]+;base64,"), "")
        val bytes = if (cleanB64.isEmpty()) ByteArray(0) else Base64.decode(cleanB64, Base64.DEFAULT)
        val part = File(tmpUploadsDir, "$uid.part")
        FileOutputStream(part, idx > 0).use { it.write(bytes) }
        if (idx < total - 1) {
            return JSONObject().put("done", false).put("uploadId", uid).put("chunkIndex", idx).put("receivedBytes", part.length())
        }
        val safeName = File(params.optString("filename", "upload.bin")).name.replace(Regex("[^\\w.\\-() ]+"), "_").take(120)
        val dir = resolveSafePath(params.optString("targetDir"), allowRoot = true)
        dir.mkdirs()
        val out = resolveSafePath(File(dir, safeName).path, allowRoot = false)
        part.copyTo(out, overwrite = true)
        part.delete()
        return JSONObject().put("done", true).put("path", out.absolutePath).put("filename", safeName).put("size", out.length())
    }

    fun readFileChunk(filePath: String?, offset: Long, length: Int): JSONObject {
        val f = resolveSafePath(filePath, allowRoot = false)
        if (!f.exists() || !f.isFile) throw IllegalArgumentException("File không tồn tại: ${f.absolutePath}")
        val total = f.length()
        val safeOffset = offset.coerceAtLeast(0L)
        val safeLen = length.coerceIn(1, 2 * 1024 * 1024)
        val toRead = (total - safeOffset).coerceIn(0L, safeLen.toLong()).toInt()
        val buf = ByteArray(toRead)
        if (toRead > 0) {
            RandomAccessFile(f, "r").use { raf ->
                raf.seek(safeOffset)
                raf.readFully(buf)
            }
        }
        return JSONObject()
            .put("filename", f.name)
            .put("totalSize", total)
            .put("offset", safeOffset)
            .put("bytesRead", toRead)
            .put("eof", safeOffset + toRead >= total)
            .put("dataBase64", Base64.encodeToString(buf, Base64.NO_WRAP))
    }

    fun execShell(command: String, cwd: String?): JSONObject {
        val p = JSONObject().put("command", command)
        if (!cwd.isNullOrBlank()) p.put("cwd", cwd)
        return execShell(p)
    }

    fun execShell(params: JSONObject): JSONObject {
        val cmd = params.optString("command").trim()
        if (cmd.isEmpty()) throw IllegalArgumentException("Lệnh không được để trống.")
        val cwdParam = params.optString("cwd").ifBlank { null }
        val stdinText = if (params.has("stdin") && !params.isNull("stdin")) params.optString("stdin") else null
        val timeoutSec = params.optLong("timeoutSec", 45L).coerceIn(5L, 120L)
        val shellPref = params.optString("shell", "sh").trim().lowercase(Locale.US)
        val shellBin = when {
            shellPref == "bash" && File("/system/bin/bash").exists() -> "/system/bin/bash"
            File("/system/bin/sh").exists() -> "/system/bin/sh"
            else -> "sh"
        }

        val root = workspaceRoot()
        val runDir = resolveSafePath(cwdParam, allowRoot = true).let { if (it.isDirectory) it else root }
        val start = System.currentTimeMillis()
        val pb = ProcessBuilder(shellBin, "-c", cmd)
        pb.directory(runDir)
        val envMap = pb.environment()
        envMap["WORKSPACE"] = root.canonicalPath
        envMap["HOME"] = root.canonicalPath
        envMap["TMPDIR"] = context.cacheDir.absolutePath
        val extraEnv = params.optJSONObject("env")
        if (extraEnv != null) {
            val keys = extraEnv.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                if (k.matches(Regex("^[A-Za-z_][A-Za-z0-9_]{0,63}$"))) {
                    envMap[k] = extraEnv.optString(k)
                }
            }
        }

        val proc = pb.start()
        if (stdinText != null) {
            try {
                proc.outputStream.use { os ->
                    os.write(stdinText.toByteArray(Charsets.UTF_8))
                    os.flush()
                }
            } catch (_: Throwable) {
            }
        } else {
            try { proc.outputStream.close() } catch (_: Throwable) {}
        }

        // Drain stdout & stderr concurrently to prevent pipe buffer deadlocks
        val stdoutRef = StringBuilder()
        val stderrRef = StringBuilder()
        val tOut = Thread {
            try {
                proc.inputStream.bufferedReader().use { r ->
                    val txt = r.readText()
                    stdoutRef.append(txt.takeLast(64000))
                }
            } catch (_: Throwable) {}
        }
        val tErr = Thread {
            try {
                proc.errorStream.bufferedReader().use { r ->
                    val txt = r.readText()
                    stderrRef.append(txt.takeLast(32000))
                }
            } catch (_: Throwable) {}
        }
        tOut.start()
        tErr.start()

        val finished = proc.waitFor(timeoutSec, TimeUnit.SECONDS)
        if (!finished) proc.destroyForcibly()
        tOut.join(2000)
        tErr.join(2000)
        val code = if (finished) proc.exitValue() else 124
        AgentEventLog.log("info", "shell_exec", "$ ${cmd.take(60)} (exit $code)")
        return JSONObject()
            .put("command", cmd)
            .put("cwd", runDir.canonicalPath)
            .put("shell", shellBin)
            .put("exitCode", code)
            .put("timedOut", !finished)
            .put("stdout", stdoutRef.toString())
            .put("stderr", stderrRef.toString())
            .put("durationMs", System.currentTimeMillis() - start)
    }
}
