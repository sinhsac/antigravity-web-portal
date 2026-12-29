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

    private fun resolvePath(raw: String?): File {
        val clean = raw?.trim().orEmpty()
        if (clean.isEmpty()) return workspaceRoot()
        val f = File(clean)
        return if (f.isAbsolute) f else File(workspaceRoot(), clean)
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
        val workspaces = JSONArray()
        workspaces.put(JSONObject().put("name", "${root.name} (Workspace)").put("path", root.absolutePath))

        val downloadDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        if (downloadDir != null && downloadDir.exists() && downloadDir.absolutePath != root.absolutePath) {
            workspaces.put(JSONObject().put("name", "Download").put("path", downloadDir.absolutePath))
        }
        val dcimDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM)
        if (dcimDir != null && dcimDir.exists()) {
            workspaces.put(JSONObject().put("name", "DCIM (Ảnh)").put("path", dcimDir.absolutePath))
        }
        val extRoot = Environment.getExternalStorageDirectory()
        if (extRoot != null && extRoot.exists() && extRoot.absolutePath != root.absolutePath) {
            workspaces.put(JSONObject().put("name", "Internal Storage").put("path", extRoot.absolutePath))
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
        val dir = resolvePath(dirPath)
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
        return JSONObject()
            .put("path", dir.absolutePath)
            .put("parent", dir.parentFile?.absolutePath ?: dir.absolutePath)
            .put("entries", arr)
    }

    fun readFilePreview(filePath: String?): JSONObject {
        val f = resolvePath(filePath)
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
        val f = resolvePath(filePath)
        f.parentFile?.mkdirs()
        f.writeText(content, Charsets.UTF_8)
        AgentEventLog.log("info", "file_save", "Đã ghi file ${f.name} (${f.length()} bytes)")
        return JSONObject()
            .put("path", f.absolutePath)
            .put("size", f.length())
            .put("savedAt", iso(System.currentTimeMillis()))
    }

    fun createFile(dirPath: String?, name: String, content: String): JSONObject {
        val dir = resolvePath(dirPath)
        val clean = File(name).name
        if (clean.isEmpty() || clean == "." || clean == "..") throw IllegalArgumentException("Tên file không hợp lệ.")
        dir.mkdirs()
        val out = File(dir, clean)
        out.writeText(content, Charsets.UTF_8)
        return JSONObject().put("path", out.absolutePath).put("size", out.length())
    }

    fun mkdirPath(dirPath: String?, name: String): JSONObject {
        val dir = resolvePath(dirPath)
        val clean = File(name).name
        if (clean.isEmpty() || clean == "." || clean == "..") throw IllegalArgumentException("Tên thư mục không hợp lệ.")
        val out = File(dir, clean)
        if (!out.exists() && !out.mkdirs()) throw IllegalStateException("Không tạo được thư mục: ${out.absolutePath}")
        return JSONObject().put("path", out.absolutePath)
    }

    fun renamePath(oldPath: String?, newPath: String?): JSONObject {
        val src = resolvePath(oldPath)
        val dst = resolvePath(newPath)
        if (!src.exists()) throw IllegalArgumentException("Đường dẫn nguồn không tồn tại.")
        if (!src.renameTo(dst)) throw IllegalStateException("Không đổi tên được ${src.name}")
        return JSONObject().put("oldPath", src.absolutePath).put("newPath", dst.absolutePath)
    }

    fun deletePath(targetPath: String?): JSONObject {
        val t = resolvePath(targetPath)
        if (!t.exists()) throw IllegalArgumentException("Đường dẫn không tồn tại.")
        val ok = if (t.isDirectory) t.deleteRecursively() else t.delete()
        if (!ok) throw IllegalStateException("Không xóa được: ${t.absolutePath}")
        return JSONObject().put("deleted", true).put("path", t.absolutePath)
    }

    fun searchFiles(dirPath: String?, query: String): JSONObject {
        val root = resolvePath(dirPath)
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
        val dir = resolvePath(targetDir)
        dir.mkdirs()
        val out = File(dir, safeName)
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
        val dir = resolvePath(params.optString("targetDir"))
        dir.mkdirs()
        val out = File(dir, safeName)
        part.copyTo(out, overwrite = true)
        part.delete()
        return JSONObject().put("done", true).put("path", out.absolutePath).put("filename", safeName).put("size", out.length())
    }

    fun readFileChunk(filePath: String?, offset: Long, length: Int): JSONObject {
        val f = resolvePath(filePath)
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
        val cmd = command.trim()
        if (cmd.isEmpty()) throw IllegalArgumentException("Lệnh không được để trống.")
        val runDir = resolvePath(cwd).let { if (it.isDirectory) it else workspaceRoot() }
        val start = System.currentTimeMillis()
        val pb = ProcessBuilder("/system/bin/sh", "-c", cmd)
        pb.directory(runDir)
        val proc = pb.start()
        val stdout = proc.inputStream.bufferedReader().readText()
        val stderr = proc.errorStream.bufferedReader().readText()
        val finished = proc.waitFor(45, TimeUnit.SECONDS)
        if (!finished) proc.destroyForcibly()
        val code = if (finished) proc.exitValue() else 124
        AgentEventLog.log("info", "shell_exec", "$ ${cmd.take(60)} (exit $code)")
        return JSONObject()
            .put("command", cmd)
            .put("cwd", runDir.absolutePath)
            .put("exitCode", code)
            .put("stdout", stdout.takeLast(64000))
            .put("stderr", stderr.takeLast(32000))
            .put("durationMs", System.currentTimeMillis() - start)
    }
}
