package info.hotrogiaiphapso.myai.extended

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.WebView
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class BrowserTool(
    private val context: Context,
    private val fileTools: FileWorkspaceTools,
    private val httpClient: OkHttpClient
) {
    companion object {
        @Volatile
        private var webViewRef: WeakReference<WebView>? = null

        fun attachWebView(wv: WebView?) {
            webViewRef = if (wv != null) WeakReference(wv) else null
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    fun browserOpen(url: String): JSONObject {
        val clean = url.trim()
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            throw IllegalArgumentException("URL phải bắt đầu bằng http:// hoặc https://")
        }
        val wv = webViewRef?.get()
        if (wv != null) {
            mainHandler.post { wv.loadUrl(clean) }
            AgentEventLog.log("info", "browser_open", "Mở trong WebView: $clean")
            return JSONObject().put("opened", true).put("mode", "webview").put("url", clean)
        }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        AgentEventLog.log("info", "browser_open", "Mở trình duyệt hệ thống: $clean")
        return JSONObject().put("opened", true).put("mode", "system_browser").put("url", clean)
    }

    fun browserFetch(params: JSONObject): JSONObject {
        val url = params.optString("url").trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            throw IllegalArgumentException("URL phải bắt đầu bằng http:// hoặc https://")
        }
        val method = params.optString("method", "GET").uppercase()
        val builder = Request.Builder().url(url).header("User-Agent", "MyAI-Extended-Android/${BuildConfig.AGENT_VERSION}")
        val hdrs = params.optJSONObject("headers")
        if (hdrs != null) {
            val keys = hdrs.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                builder.header(k, hdrs.optString(k))
            }
        }
        val bodyStr = if (params.has("body") && !params.isNull("body")) params.optString("body") else null
        if (method in listOf("POST", "PUT", "PATCH", "DELETE")) {
            val ct = hdrs?.optString("Content-Type")?.ifBlank { "application/json" } ?: "application/json"
            builder.method(method, (bodyStr ?: "").toRequestBody(ct.toMediaTypeOrNull()))
        } else {
            builder.get()
        }

        httpClient.newCall(builder.build()).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            val ctype = resp.header("Content-Type") ?: ""
            val plain = if (ctype.contains("html", ignoreCase = true)) {
                raw.replace(Regex("<(script|style|noscript)[^>]*>[\\s\\S]*?</\\1>", RegexOption.IGNORE_CASE), " ")
                    .replace(Regex("<[^>]+>"), " ")
                    .replace(Regex("\\s+"), " ")
                    .trim()
            } else {
                raw
            }
            return JSONObject()
                .put("url", resp.request.url.toString())
                .put("status", resp.code)
                .put("contentType", ctype)
                .put("text", plain.take(30000))
                .put("htmlPreview", raw.take(12000))
        }
    }

    fun browserEval(script: String): JSONObject {
        val wv = webViewRef?.get()
            ?: throw IllegalStateException("WebView chưa mở (hãy mở ứng dụng MyAI Extended trên màn hình điện thoại).")
        val latch = CountDownLatch(1)
        val resultRef = AtomicReference<String>("")
        mainHandler.post {
            wv.evaluateJavascript(script) { value ->
                resultRef.set(value ?: "null")
                latch.countDown()
            }
        }
        if (!latch.await(15, TimeUnit.SECONDS)) {
            throw IllegalStateException("WebView evaluateJavascript timeout.")
        }
        return JSONObject().put("result", resultRef.get()).put("url", wv.url ?: "")
    }

    fun browserScreenshot(url: String?, targetDir: String?): JSONObject {
        val wv = webViewRef?.get()
            ?: throw IllegalStateException("WebView chưa mở (hãy mở ứng dụng MyAI Extended trên màn hình để chụp WebView).")
        if (!url.isNullOrBlank() && (url.startsWith("http://") || url.startsWith("https://"))) {
            mainHandler.post { wv.loadUrl(url.trim()) }
            Thread.sleep(2500)
        }
        val latch = CountDownLatch(1)
        val bytesRef = AtomicReference<ByteArray?>()
        val errRef = AtomicReference<Throwable?>()
        mainHandler.post {
            try {
                val w = wv.width.coerceAtLeast(720)
                val h = wv.height.coerceAtLeast(900)
                val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(bmp)
                wv.draw(canvas)
                val baos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.PNG, 90, baos)
                bmp.recycle()
                bytesRef.set(baos.toByteArray())
            } catch (t: Throwable) {
                errRef.set(t)
            } finally {
                latch.countDown()
            }
        }
        if (!latch.await(12, TimeUnit.SECONDS)) throw IllegalStateException("Chụp WebView timeout.")
        errRef.get()?.let { throw it }
        val png = bytesRef.get() ?: throw IllegalStateException("Không chụp được ảnh WebView.")
        val baseDir = if (!targetDir.isNullOrBlank()) File(targetDir) else fileTools.workspaceRoot()
        val outDir = File(baseDir, ".myai-captures").apply { mkdirs() }
        val outFile = File(outDir, "webview-${System.currentTimeMillis()}.png")
        outFile.writeBytes(png)
        return JSONObject()
            .put("path", outFile.absolutePath)
            .put("size", png.size)
            .put("mimeType", "image/png")
            .put("previewBase64", if (png.size <= 2 * 1024 * 1024) Base64.encodeToString(png, Base64.NO_WRAP) else "")
    }
}
