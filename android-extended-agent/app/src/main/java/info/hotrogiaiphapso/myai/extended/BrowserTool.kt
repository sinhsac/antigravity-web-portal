package info.hotrogiaiphapso.myai.extended

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.lang.ref.WeakReference
import java.util.Locale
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

        @Volatile
        private var offscreenWebView: WebView? = null

        @Volatile
        private var pageLoadLatch: CountDownLatch? = null

        private val KNOWN_BROWSERS = listOf(
            "com.android.chrome" to "Google Chrome",
            "com.chrome.beta" to "Chrome Beta",
            "com.chrome.dev" to "Chrome Dev",
            "com.sec.android.app.sbrowser" to "Samsung Internet",
            "org.mozilla.firefox" to "Firefox",
            "com.microsoft.emmx" to "Microsoft Edge",
            "com.brave.browser" to "Brave"
        )

        fun attachWebView(wv: WebView?) {
            webViewRef = if (wv != null) WeakReference(wv) else null
        }

        fun notifyPageFinished() {
            pageLoadLatch?.countDown()
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    private fun isPackageInstalled(pkg: String): String? {
        return try {
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(pkg, 0)
            }
            pi.versionName ?: "installed"
        } catch (_: Throwable) {
            null
        }
    }

    fun findChromePackage(): String? {
        for (pkg in listOf("com.android.chrome", "com.chrome.beta", "com.chrome.dev")) {
            if (isPackageInstalled(pkg) != null) return pkg
        }
        return null
    }

    fun listBrowsers(): JSONObject {
        val arr = JSONArray()
        for ((pkg, label) in KNOWN_BROWSERS) {
            val ver = isPackageInstalled(pkg)
            if (ver != null) {
                arr.put(JSONObject().put("package", pkg).put("name", label).put("version", ver))
            }
        }
        val wvPkg = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val p = WebView.getCurrentWebViewPackage()
                if (p != null) "${p.packageName} (${p.versionName})" else "Android System WebView"
            } catch (_: Throwable) {
                "Android System WebView"
            }
        } else {
            "Android System WebView"
        }
        val chromePkg = findChromePackage()
        return JSONObject()
            .put("browsers", arr)
            .put("chromeInstalled", chromePkg != null)
            .put("chromePackage", chromePkg ?: "")
            .put("webViewEngine", wvPkg)
            .put("visibleWebViewAttached", webViewRef?.get() != null)
            .put("note", "Dùng engine='chrome' để mở trực tiếp trong app Google Chrome trên máy, hoặc engine='webview' (Chromium Engine) để tự động điều hướng, đọc DOM, click, nhập liệu, chạy JS và chụp màn hình (chạy được cả ở nền).")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView(): Pair<WebView, String> {
        val attached = webViewRef?.get()
        if (attached != null) return attached to "webview_visible"

        val existing = offscreenWebView
        if (existing != null) return existing to "webview_headless"

        val latch = CountDownLatch(1)
        val ref = AtomicReference<WebView?>()
        val err = AtomicReference<Throwable?>()
        mainHandler.post {
            try {
                val wv = WebView(context.applicationContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.databaseEnabled = true
                    settings.cacheMode = WebSettings.LOAD_DEFAULT
                    settings.useWideViewPort = true
                    settings.loadWithOverviewMode = true
                    webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, url: String?) {
                            notifyPageFinished()
                        }
                    }
                    measure(
                        View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY)
                    )
                    layout(0, 0, 1080, 1920)
                }
                offscreenWebView = wv
                ref.set(wv)
            } catch (t: Throwable) {
                err.set(t)
            } finally {
                latch.countDown()
            }
        }
        latch.await(10, TimeUnit.SECONDS)
        err.get()?.let { throw it }
        val created = ref.get() ?: throw IllegalStateException("Không khởi tạo được Chromium WebView trên thiết bị.")
        return created to "webview_headless"
    }

    private fun evalJsSync(wv: WebView, script: String, timeoutSec: Long = 15): Pair<String, String> {
        val latch = CountDownLatch(1)
        val resultRef = AtomicReference<String>("")
        val urlRef = AtomicReference<String>("")
        mainHandler.post {
            urlRef.set(wv.url ?: "")
            wv.evaluateJavascript(script) { value ->
                resultRef.set(value ?: "null")
                latch.countDown()
            }
        }
        if (!latch.await(timeoutSec, TimeUnit.SECONDS)) {
            throw IllegalStateException("WebView evaluateJavascript timeout.")
        }
        return resultRef.get() to urlRef.get()
    }

    private fun decodeJsStringResult(raw: String): String {
        if (raw == "null" || raw == "undefined" || raw.isBlank()) return ""
        return try {
            JSONArray("[$raw]").optString(0, raw)
        } catch (_: Throwable) {
            raw
        }
    }

    fun openInChromeExternal(url: String): JSONObject {
        val clean = url.trim()
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            throw IllegalArgumentException("URL phải bắt đầu bằng http:// hoặc https://")
        }
        val chromePkg = findChromePackage()
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (chromePkg != null) setPackage(chromePkg)
        }
        try {
            context.startActivity(intent)
        } catch (_: Throwable) {
            // Fallback to default system browser if Chrome package rejects intent
            val fallback = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallback)
            AgentEventLog.log("info", "browser_open", "Mở trình duyệt mặc định: $clean")
            return JSONObject().put("opened", true).put("mode", "system_browser").put("url", clean)
        }
        val mode = if (chromePkg != null) "chrome ($chromePkg)" else "system_browser"
        AgentEventLog.log("info", "browser_open", "Mở trong $mode: $clean")
        return JSONObject()
            .put("opened", true)
            .put("mode", if (chromePkg != null) "chrome" else "system_browser")
            .put("package", chromePkg ?: "")
            .put("url", clean)
    }

    fun browserOpen(url: String): JSONObject {
        return browserOpen(JSONObject().put("url", url))
    }

    fun browserOpen(params: JSONObject): JSONObject {
        val clean = params.optString("url").trim()
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            throw IllegalArgumentException("URL phải bắt đầu bằng http:// hoặc https://")
        }
        val engine = params.optString("engine", "auto").lowercase(Locale.US)
        if (engine == "chrome" || engine == "system") {
            return openInChromeExternal(clean)
        }
        val (wv, mode) = ensureWebView()
        mainHandler.post { wv.loadUrl(clean) }
        AgentEventLog.log("info", "browser_open", "Mở trong $mode: $clean")
        return JSONObject().put("opened", true).put("mode", mode).put("url", clean)
    }

    fun browserNavigate(params: JSONObject): JSONObject {
        val clean = params.optString("url").trim()
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            throw IllegalArgumentException("URL phải bắt đầu bằng http:// hoặc https://")
        }
        val engine = params.optString("engine", "webview").lowercase(Locale.US)
        if (engine == "chrome") {
            return openInChromeExternal(clean)
        }
        val waitMs = params.optLong("waitMs", 900L).coerceIn(100L, 10000L)
        val timeoutSec = params.optLong("timeoutSec", 18L).coerceIn(5L, 45L)
        val (wv, mode) = ensureWebView()

        val latch = CountDownLatch(1)
        pageLoadLatch = latch
        mainHandler.post { wv.loadUrl(clean) }
        val loaded = latch.await(timeoutSec, TimeUnit.SECONDS)
        if (pageLoadLatch === latch) pageLoadLatch = null
        Thread.sleep(waitMs)

        val content = browserGetContent(params)
        content.put("navigated", true)
        content.put("pageFinished", loaded)
        content.put("engine", mode)
        AgentEventLog.log("info", "browser_navigate", "Duyệt ($mode): ${content.optString("url", clean)}")
        return content
    }

    fun browserGetContent(params: JSONObject): JSONObject {
        val maxChars = params.optInt("maxChars", 20000).coerceIn(1000, 60000)
        val (wv, mode) = ensureWebView()
        val js = """
            (function() {
              try {
                var text = (document.body && document.body.innerText) ? document.body.innerText.trim() : '';
                var links = Array.from(document.querySelectorAll('a[href]')).slice(0, 40).map(function(a) {
                  return { text: (a.innerText || a.textContent || '').trim().slice(0, 80), href: a.href };
                }).filter(function(l) { return l.href && (l.text || l.href); });
                var inputs = Array.from(document.querySelectorAll('input,textarea,button,select')).slice(0, 30).map(function(el) {
                  return {
                    tag: el.tagName.toLowerCase(),
                    type: el.type || '',
                    id: el.id || '',
                    name: el.name || '',
                    placeholder: el.placeholder || '',
                    text: (el.innerText || el.value || '').trim().slice(0, 60)
                  };
                });
                return JSON.stringify({
                  url: location.href,
                  title: document.title || '',
                  text: text.slice(0, $maxChars),
                  textLength: text.length,
                  links: links,
                  inputs: inputs
                });
              } catch (e) {
                return JSON.stringify({ error: String(e), url: location.href });
              }
            })();
        """.trimIndent()
        val (raw, curUrl) = evalJsSync(wv, js)
        val decoded = decodeJsStringResult(raw)
        return try {
            JSONObject(decoded).put("engine", mode)
        } catch (_: Throwable) {
            JSONObject().put("url", curUrl).put("engine", mode).put("raw", decoded.take(maxChars))
        }
    }

    fun browserAction(params: JSONObject): JSONObject {
        val op = params.optString("op", "").ifBlank { params.optString("action", "") }.lowercase(Locale.US)
        val selector = params.optString("selector", "")
        val textVal = params.optString("text", "")
        val direction = params.optString("direction", "down").lowercase(Locale.US)
        val amount = params.optInt("amount", 700).coerceIn(50, 5000)
        val submit = params.optBoolean("submit", false)
        val (wv, mode) = ensureWebView()

        if (op == "back" || op == "forward" || op == "reload") {
            val latch = CountDownLatch(1)
            mainHandler.post {
                when (op) {
                    "back" -> if (wv.canGoBack()) wv.goBack()
                    "forward" -> if (wv.canGoForward()) wv.goForward()
                    "reload" -> wv.reload()
                }
                latch.countDown()
            }
            latch.await(5, TimeUnit.SECONDS)
            Thread.sleep(700)
            val info = browserGetContent(JSONObject().put("maxChars", 6000))
            return info.put("op", op).put("engine", mode)
        }

        val selJson = JSONObject.quote(selector)
        val txtJson = JSONObject.quote(textVal)
        val js = when (op) {
            "click" -> """
                (function() {
                  var sel = $selJson;
                  var txt = $txtJson.trim().toLowerCase();
                  var el = sel ? document.querySelector(sel) : null;
                  if (!el && txt) {
                    var all = Array.from(document.querySelectorAll('a,button,input[type=submit],input[type=button],[role=button]'));
                    el = all.find(function(n) { return ((n.innerText || n.value || n.getAttribute('aria-label') || '').trim().toLowerCase().indexOf(txt) >= 0); });
                  }
                  if (!el) return JSON.stringify({ clicked: false, error: 'Không tìm thấy phần tử để click.' });
                  el.scrollIntoView({ behavior: 'instant', block: 'center' });
                  el.click();
                  return JSON.stringify({ clicked: true, tag: el.tagName, text: (el.innerText || el.value || '').trim().slice(0, 80), url: location.href });
                })();
            """.trimIndent()
            "type", "fill" -> """
                (function() {
                  var sel = $selJson;
                  var val = $txtJson;
                  var el = sel ? document.querySelector(sel) : document.querySelector('input:not([type=hidden]),textarea');
                  if (!el) return JSON.stringify({ typed: false, error: 'Không tìm thấy ô nhập liệu.' });
                  el.focus();
                  el.value = val;
                  el.dispatchEvent(new Event('input', { bubbles: true }));
                  el.dispatchEvent(new Event('change', { bubbles: true }));
                  if (${if (submit) "true" else "false"} && el.form) { el.form.submit(); }
                  return JSON.stringify({ typed: true, tag: el.tagName, name: el.name || el.id || '', length: val.length, submitted: ${if (submit) "true" else "false"} });
                })();
            """.trimIndent()
            "scroll" -> """
                (function() {
                  var dir = ${JSONObject.quote(direction)};
                  if (dir === 'top') window.scrollTo(0, 0);
                  else if (dir === 'bottom') window.scrollTo(0, document.body.scrollHeight);
                  else if (dir === 'up') window.scrollBy(0, -$amount);
                  else window.scrollBy(0, $amount);
                  return JSON.stringify({ scrolled: true, scrollY: window.scrollY, scrollHeight: document.body.scrollHeight });
                })();
            """.trimIndent()
            else -> throw IllegalArgumentException("browser_action op không hợp lệ: $op (hỗ trợ: click, type, scroll, back, forward, reload)")
        }
        val (raw, curUrl) = evalJsSync(wv, js)
        Thread.sleep(600)
        val decoded = decodeJsStringResult(raw)
        val resObj = try { JSONObject(decoded) } catch (_: Throwable) { JSONObject().put("result", decoded) }
        resObj.put("op", op).put("engine", mode)
        if (!resObj.has("url")) resObj.put("url", curUrl)
        AgentEventLog.log("info", "browser_$op", "$op (${selector.ifBlank { textVal.take(30) }})")
        return resObj
    }

    fun browserFetch(params: JSONObject): JSONObject {
        val url = params.optString("url").trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            throw IllegalArgumentException("URL phải bắt đầu bằng http:// hoặc https://")
        }
        val method = params.optString("method", "GET").uppercase()
        val builder = Request.Builder().url(url).header("User-Agent", "Mozilla/5.0 (Linux; Android ${Build.VERSION.RELEASE}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36")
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
        val (wv, mode) = ensureWebView()
        val (raw, url) = evalJsSync(wv, script)
        return JSONObject().put("result", raw).put("url", url).put("engine", mode)
    }

    fun browserScreenshot(url: String?, targetDir: String?): JSONObject {
        val (wv, mode) = ensureWebView()
        if (!url.isNullOrBlank() && (url.startsWith("http://") || url.startsWith("https://"))) {
            val loadLatch = CountDownLatch(1)
            pageLoadLatch = loadLatch
            mainHandler.post { wv.loadUrl(url.trim()) }
            loadLatch.await(15, TimeUnit.SECONDS)
            if (pageLoadLatch === loadLatch) pageLoadLatch = null
            Thread.sleep(900)
        }
        val latch = CountDownLatch(1)
        val bytesRef = AtomicReference<ByteArray?>()
        val errRef = AtomicReference<Throwable?>()
        val dimRef = AtomicReference<Pair<Int, Int>>(1080 to 1600)
        val curUrlRef = AtomicReference<String>("")
        mainHandler.post {
            try {
                val w = wv.width.coerceAtLeast(1080)
                val h = wv.height.coerceAtLeast(1600)
                if (wv.width == 0 || wv.height == 0) {
                    wv.measure(
                        View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY)
                    )
                    wv.layout(0, 0, w, h)
                }
                dimRef.set(w to h)
                curUrlRef.set(wv.url ?: "")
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
        val baseDir = fileTools.resolveSafePath(targetDir, allowRoot = true)
        val outDir = File(baseDir, ".myai-captures").apply { mkdirs() }
        val outFile = File(outDir, "webview-${System.currentTimeMillis()}.png")
        outFile.writeBytes(png)
        val (w, h) = dimRef.get()
        return JSONObject()
            .put("path", outFile.absolutePath)
            .put("size", png.size)
            .put("width", w)
            .put("height", h)
            .put("url", curUrlRef.get())
            .put("engine", mode)
            .put("mimeType", "image/png")
            .put("previewBase64", if (png.size <= 2 * 1024 * 1024) Base64.encodeToString(png, Base64.NO_WRAP) else "")
    }
}
