package info.hotrogiaiphapso.myai.extended

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.text.InputType
import android.view.ViewGroup
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private val io = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient()

    private lateinit var statusView: TextView
    private lateinit var logsView: TextView
    private lateinit var etUser: EditText
    private lateinit var etPass: EditText
    private lateinit var etName: EditText
    private lateinit var etServer: EditText
    private lateinit var etKey: EditText
    private lateinit var etWorkspace: EditText
    private lateinit var webView: WebView

    private val logListener: () -> Unit = {
        runOnUiThread { refreshUi() }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = "MyAI Extended v${BuildConfig.AGENT_VERSION} (${BuildConfig.BUILD_COMMIT})"

        val cfg = AgentConfig.load(this)
        val root = ScrollView(this)
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(36, 28, 36, 48)
        }
        root.addView(col, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        fun heading(text: String) = TextView(this).apply {
            this.text = text
            textSize = 16f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 24, 0, 8)
        }

        fun input(hint: String, value: String = "", isPassword: Boolean = false) = EditText(this).apply {
            this.hint = hint
            setText(value)
            if (isPassword) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }

        val versionBanner = TextView(this).apply {
            text = "MyAI Extended Agent • v${BuildConfig.AGENT_VERSION} (commit ${BuildConfig.BUILD_COMMIT})\nTools: Files • Workspace • Browser • Camera • USB OTG • Shell"
            textSize = 13f
            setTextColor(Color.parseColor("#334155"))
        }
        col.addView(versionBanner)

        statusView = TextView(this).apply {
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setPadding(24, 16, 24, 16)
            setBackgroundColor(Color.parseColor("#E2E8F0"))
        }
        col.addView(statusView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = 16
        })

        // Permission helpers
        col.addView(heading("1. Cấp quyền Android (Files, Camera, Thông báo)"))
        val permRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnPerm = Button(this).apply {
            text = "Camera & Thông báo"
            setOnClickListener { requestRuntimePermissions() }
        }
        val btnAllFiles = Button(this).apply {
            text = "Quyền All Files"
            setOnClickListener { requestAllFilesAccess() }
        }
        permRow.addView(btnPerm, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        permRow.addView(btnAllFiles, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        col.addView(permRow)

        // Quick Pair with hotrogiaiphapso.info
        col.addView(heading("2. Ghép nối nhanh (tài khoản hotrogiaiphapso.info)"))
        etUser = input("Tên đăng nhập (user hoặc admin)")
        etPass = input("Mật khẩu", isPassword = true)
        etName = input("Tên hiển thị máy Android", cfg.agentName)
        col.addView(etUser)
        col.addView(etPass)
        col.addView(etName)
        val btnPair = Button(this).apply {
            text = "🔐 Ghép nối & Kết nối ngay"
            setOnClickListener { doPair() }
        }
        col.addView(btnPair)

        // Manual Config & Workspace
        col.addView(heading("3. Cấu hình Workspace & Agent Key"))
        etServer = input("WebSocket Server URL", cfg.serverUrl)
        etKey = input("Agent Key (agyk_...)", cfg.agentKey, isPassword = true)
        etWorkspace = input("Thư mục Workspace (VD: /storage/emulated/0/MyAI-Workspace)", cfg.workspaceDir)
        col.addView(etServer)
        col.addView(etKey)
        col.addView(etWorkspace)

        val ctlRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnSave = Button(this).apply {
            text = "💾 Lưu & Kết nối"
            setOnClickListener {
                AgentConfig.save(
                    this@MainActivity,
                    AgentSettings(
                        serverUrl = etServer.text.toString(),
                        portalUrl = cfg.portalUrl,
                        agentKey = etKey.text.toString(),
                        agentName = etName.text.toString(),
                        workspaceDir = etWorkspace.text.toString()
                    )
                )
                startAgentService(AgentForegroundService.ACTION_RECONNECT)
                Toast.makeText(this@MainActivity, "Đã lưu & đang kết nối...", Toast.LENGTH_SHORT).show()
            }
        }
        val btnStop = Button(this).apply {
            text = "⏹ Dừng Service"
            setOnClickListener {
                startAgentService(AgentForegroundService.ACTION_STOP)
            }
        }
        ctlRow.addView(btnSave, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        ctlRow.addView(btnStop, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        col.addView(ctlRow)

        // Embedded WebView for Browser Tool (browser_open / browser_eval / browser_screenshot)
        col.addView(heading("4. Extended Browser (WebView cho AGY điều khiển)"))
        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            webViewClient = WebViewClient()
            loadUrl("https://myai.hotrogiaiphapso.info")
        }
        col.addView(webView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 520))
        BrowserTool.attachWebView(webView)

        // Live Event Logs
        col.addView(heading("5. Nhật ký sự kiện (Live Logs)"))
        logsView = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            textSize = 11.5f
            setBackgroundColor(Color.parseColor("#0F172A"))
            setTextColor(Color.parseColor("#E2E8F0"))
            setPadding(20, 16, 20, 16)
        }
        col.addView(logsView)

        setContentView(root)
        AgentEventLog.addListener(logListener)
        refreshUi()

        if (cfg.agentKey.isNotBlank()) {
            startAgentService(AgentForegroundService.ACTION_START)
        }
    }

    override fun onDestroy() {
        AgentEventLog.removeListener(logListener)
        BrowserTool.attachWebView(null)
        super.onDestroy()
    }

    private fun startAgentService(action: String) {
        val intent = Intent(this, AgentForegroundService::class.java).apply { this.action = action }
        if (action == AgentForegroundService.ACTION_STOP) {
            startService(intent)
        } else {
            ContextCompat.startForegroundService(this, intent)
        }
    }

    private fun requestRuntimePermissions() {
        val perms = mutableListOf(Manifest.permission.CAMERA)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            perms.add(Manifest.permission.READ_EXTERNAL_STORAGE)
            perms.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
        ActivityCompat.requestPermissions(this, perms.toTypedArray(), 1001)
    }

    private fun requestAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (Environment.isExternalStorageManager()) {
                Toast.makeText(this, "Đã có quyền truy cập toàn bộ tệp (All Files Access)!", Toast.LENGTH_SHORT).show()
                return
            }
            try {
                val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            } catch (_: Throwable) {
                startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            }
        } else {
            requestRuntimePermissions()
        }
    }

    private fun doPair() {
        val username = etUser.text.toString().trim()
        val password = etPass.text.toString()
        val name = etName.text.toString().trim().ifEmpty { "Android Extended" }
        val wsUrl = etServer.text.toString().trim().ifEmpty { AgentConfig.DEFAULT_WS_URL }
        val portalBase = wsUrl.replace("wss://", "https://").replace("ws://", "http://").substringBefore("/agent/ws")

        if (username.isEmpty() || password.isEmpty()) {
            Toast.makeText(this, "Vui lòng nhập tên đăng nhập và mật khẩu.", Toast.LENGTH_SHORT).show()
            return
        }
        AgentEventLog.log("info", "pair", "Đang ghép nối $username tới $portalBase...")
        io.execute {
            try {
                val body = JSONObject()
                    .put("username", username)
                    .put("password", password)
                    .put("name", name)
                    .toString()
                    .toRequestBody("application/json; charset=utf-8".toMediaType())
                val req = Request.Builder().url("$portalBase/api/agent-keys/pair").post(body).build()
                http.newCall(req).execute().use { resp ->
                    val txt = resp.body?.string().orEmpty()
                    val json = try { JSONObject(txt) } catch (_: Throwable) { JSONObject() }
                    if (!resp.isSuccessful || json.optString("plainKey").isBlank()) {
                        throw IllegalStateException(json.optString("error").ifBlank { "HTTP ${resp.code}" })
                    }
                    val plainKey = json.getString("plainKey")
                    val returnedWs = json.optString("wsUrl").ifBlank { wsUrl }
                    AgentConfig.save(
                        this,
                        AgentSettings(
                            serverUrl = returnedWs,
                            portalUrl = portalBase,
                            agentKey = plainKey,
                            agentName = name,
                            workspaceDir = etWorkspace.text.toString()
                        )
                    )
                    AgentEventLog.log("info", "paired", "Ghép nối thành công cho $username!")
                    runOnUiThread {
                        etPass.setText("")
                        etKey.setText(plainKey)
                        etServer.setText(returnedWs)
                        startAgentService(AgentForegroundService.ACTION_RECONNECT)
                        Toast.makeText(this, "Ghép nối thành công! Đang kết nối Server...", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (t: Throwable) {
                AgentEventLog.log("error", "pair_failed", t.message ?: "Ghép nối thất bại")
                runOnUiThread {
                    Toast.makeText(this, "Ghép nối thất bại: ${t.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun refreshUi() {
        val status = AgentEventLog.connectionStatus
        statusView.text = "Trạng thái: ${status.uppercase()} — ${AgentEventLog.statusDetail}"
        when (status) {
            "online" -> {
                statusView.setBackgroundColor(Color.parseColor("#DCFCE7"))
                statusView.setTextColor(Color.parseColor("#166534"))
            }
            "connecting" -> {
                statusView.setBackgroundColor(Color.parseColor("#FEF3C7"))
                statusView.setTextColor(Color.parseColor("#92400E"))
            }
            else -> {
                statusView.setBackgroundColor(Color.parseColor("#FEE2E2"))
                statusView.setTextColor(Color.parseColor("#991B1B"))
            }
        }
        logsView.text = AgentEventLog.recentText(50)
    }
}
