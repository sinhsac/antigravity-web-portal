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
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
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
import java.io.File
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private data class PrimaryAgentItem(
        val id: String,
        val name: String,
        val platform: String,
        val online: Boolean
    ) {
        override fun toString(): String {
            val dot = if (online) "🟢" else "⚪"
            return "$dot $name ($platform)"
        }
    }

    private val io = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient()

    private lateinit var statusView: TextView
    private lateinit var otgInfoView: TextView
    private lateinit var logsView: TextView
    private lateinit var etUser: EditText
    private lateinit var etPass: EditText
    private lateinit var spinnerParent: Spinner
    private lateinit var etName: EditText
    private lateinit var etServer: EditText
    private lateinit var etKey: EditText
    private lateinit var etParentId: EditText
    private lateinit var etWorkspace: EditText
    private var webView: WebView? = null

    private val primaryAgents = mutableListOf<PrimaryAgentItem>()
    private lateinit var parentAdapter: ArrayAdapter<PrimaryAgentItem>
    private var tempJwtToken: String = ""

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
            setPadding(36, 28, 36, 56)
        }
        root.addView(col, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        fun heading(text: String) = TextView(this).apply {
            this.text = text
            textSize = 15.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 26, 0, 8)
        }

        fun input(hint: String, value: String = "", isPassword: Boolean = false) = EditText(this).apply {
            this.hint = hint
            setText(value)
            if (isPassword) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }

        val versionBanner = TextView(this).apply {
            text = "MyAI Extended Agent • v${BuildConfig.AGENT_VERSION} (commit ${BuildConfig.BUILD_COMMIT})\nThiết bị B gắn vào 1 Agent A • Files • Browser • Camera • USB OTG"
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

        // Section 1: Permissions & USB OTG check
        col.addView(heading("1. Quyền hệ thống & Cổng USB OTG"))
        val permRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnPerm = Button(this).apply {
            text = "Camera / TB"
            setOnClickListener { requestRuntimePermissions() }
        }
        val btnAllFiles = Button(this).apply {
            text = "All Files"
            setOnClickListener { requestAllFilesAccess() }
        }
        val btnOtg = Button(this).apply {
            text = "🔌 Quét OTG"
            setOnClickListener { scanUsbOtg() }
        }
        permRow.addView(btnPerm, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        permRow.addView(btnAllFiles, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        permRow.addView(btnOtg, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        col.addView(permRow)

        otgInfoView = TextView(this).apply {
            text = "USB OTG: bấm 'Quét OTG' khi đã cắm thiết bị vào cổng USB-C/OTG."
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
            setPadding(8, 8, 8, 4)
        }
        col.addView(otgInfoView)

        // Section 2: Connect 1 Extended Agent (B) -> 1 Primary Agent (A)
        col.addView(heading("2. Kết nối vào 1 Agent chính (Agent A)"))
        etUser = input("Tên đăng nhập hotrogiaiphapso.info (user hoặc admin)")
        etPass = input("Mật khẩu", isPassword = true)
        col.addView(etUser)
        col.addView(etPass)

        val btnLoadAgents = Button(this).apply {
            text = "🔍 Đăng nhập & Tải danh sách Agent A"
            setOnClickListener { loginAndLoadPrimaryAgents() }
        }
        col.addView(btnLoadAgents)

        val lblPick = TextView(this).apply {
            text = "Chọn Agent A cần gắn thiết bị Android này vào:"
            textSize = 13f
            setPadding(0, 14, 0, 4)
        }
        col.addView(lblPick)

        spinnerParent = Spinner(this)
        parentAdapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, primaryAgents)
        spinnerParent.adapter = parentAdapter
        if (cfg.parentAgentId.isNotBlank()) {
            primaryAgents.add(
                PrimaryAgentItem(
                    id = cfg.parentAgentId,
                    name = cfg.parentAgentName.ifBlank { cfg.parentAgentId },
                    platform = "đã lưu",
                    online = true
                )
            )
            parentAdapter.notifyDataSetChanged()
        }
        col.addView(spinnerParent)

        etName = input("Tên hiển thị điện thoại này (Thiết bị B)", cfg.agentName)
        etWorkspace = input("Thư mục Workspace chia sẻ trên Android", cfg.workspaceDir)
        col.addView(etName)
        col.addView(etWorkspace)

        val wsRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnWsDef = Button(this).apply {
            text = "MyAI-Workspace"
            setOnClickListener {
                etWorkspace.setText(File(Environment.getExternalStorageDirectory(), "MyAI-Workspace").absolutePath)
            }
        }
        val btnWsDl = Button(this).apply {
            text = "Download"
            setOnClickListener {
                etWorkspace.setText(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).absolutePath)
            }
        }
        val btnWsDcim = Button(this).apply {
            text = "DCIM"
            setOnClickListener {
                etWorkspace.setText(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM).absolutePath)
            }
        }
        wsRow.addView(btnWsDef, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f))
        wsRow.addView(btnWsDl, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        wsRow.addView(btnWsDcim, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.8f))
        col.addView(wsRow)

        val btnBindConnect = Button(this).apply {
            text = "🔗 Gắn & Kết nối vào Agent A đã chọn"
            setOnClickListener { pairAndBindToSelectedAgentA() }
        }
        col.addView(btnBindConnect)

        // Section 3: Manual Config
        col.addView(heading("3. Cấu hình thủ công & Điều khiển dịch vụ"))
        etServer = input("Server WebSocket URL", cfg.serverUrl)
        etKey = input("Agent Key (agyk_...)", cfg.agentKey, isPassword = true)
        etParentId = input("Agent A ID (VD: local hoặc remote:...)", cfg.parentAgentId)
        col.addView(etServer)
        col.addView(etKey)
        col.addView(etParentId)

        val ctlRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnSave = Button(this).apply {
            text = "💾 Lưu & Kết nối"
            setOnClickListener {
                val selectedParent = spinnerParent.selectedItem as? PrimaryAgentItem
                val pid = etParentId.text.toString().trim().ifEmpty { selectedParent?.id ?: "" }
                val pname = if (pid == selectedParent?.id) selectedParent.name else pid
                AgentConfig.save(
                    this@MainActivity,
                    AgentSettings(
                        serverUrl = etServer.text.toString(),
                        portalUrl = cfg.portalUrl,
                        agentKey = etKey.text.toString(),
                        agentName = etName.text.toString(),
                        workspaceDir = etWorkspace.text.toString(),
                        parentAgentId = pid,
                        parentAgentName = pname
                    )
                )
                startAgentService(AgentForegroundService.ACTION_RECONNECT)
                Toast.makeText(this@MainActivity, "Đã lưu & đang kết nối tới Agent A...", Toast.LENGTH_SHORT).show()
            }
        }
        val btnStop = Button(this).apply {
            text = "⏹ Dừng Service"
            setOnClickListener { startAgentService(AgentForegroundService.ACTION_STOP) }
        }
        ctlRow.addView(btnSave, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        ctlRow.addView(btnStop, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        col.addView(ctlRow)

        // Section 4: Embedded WebView (safe try/catch so missing WebView never crashes launch)
        col.addView(heading("4. Extended Browser (WebView)"))
        try {
            val wv = WebView(this).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                webViewClient = WebViewClient()
                loadUrl("https://myai.hotrogiaiphapso.info")
            }
            webView = wv
            col.addView(wv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 460))
            BrowserTool.attachWebView(wv)
        } catch (t: Throwable) {
            col.addView(TextView(this).apply {
                text = "WebView không khả dụng trên máy này (${t.message}). browser_fetch vẫn hoạt động bình thường."
                textSize = 12f
            })
        }

        // Section 5: Live Event Logs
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
        try { webView?.destroy() } catch (_: Throwable) {}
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
                Toast.makeText(this, "Đã có quyền All Files Access!", Toast.LENGTH_SHORT).show()
                return
            }
            try {
                startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
            } catch (_: Throwable) {
                startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            }
        } else {
            requestRuntimePermissions()
        }
    }

    private fun scanUsbOtg() {
        try {
            val usbTool = UsbOtgTool(this)
            val res = usbTool.listDevices()
            val arr = res.optJSONArray("devices")
            if (arr == null || arr.length() == 0) {
                otgInfoView.text = "USB OTG: Chưa phát hiện thiết bị USB nào cắm vào cổng OTG."
                return
            }
            val lines = mutableListOf<String>()
            for (i in 0 until arr.length()) {
                val d = arr.getJSONObject(i)
                val name = d.optString("deviceName")
                val prod = d.optString("productName").ifBlank { "${d.optString("vendorHex")}:${d.optString("productHex")}" }
                val perm = d.optBoolean("hasPermission")
                lines.add("• $prod ($name) — ${if (perm) "Đã cấp quyền" else "Chưa cấp quyền"}")
                if (!perm) {
                    try { usbTool.requestPermission(name) } catch (_: Throwable) {}
                }
            }
            otgInfoView.text = "USB OTG (${arr.length()} thiết bị):\n" + lines.joinToString("\n")
        } catch (t: Throwable) {
            otgInfoView.text = "Lỗi USB OTG: ${t.message}"
        }
    }

    private fun portalBaseUrl(): String {
        val wsUrl = etServer.text.toString().trim().ifEmpty { AgentConfig.DEFAULT_WS_URL }
        return wsUrl.replace("wss://", "https://").replace("ws://", "http://").substringBefore("/agent/ws")
    }

    private fun loginAndLoadPrimaryAgents() {
        val username = etUser.text.toString().trim()
        val password = etPass.text.toString()
        val base = portalBaseUrl()
        if (username.isEmpty() || password.isEmpty()) {
            Toast.makeText(this, "Vui lòng nhập tên đăng nhập và mật khẩu.", Toast.LENGTH_SHORT).show()
            return
        }
        AgentEventLog.log("info", "login", "Đang đăng nhập $username để tải danh sách Agent A...")
        io.execute {
            try {
                val loginBody = JSONObject()
                    .put("username", username)
                    .put("password", password)
                    .toString()
                    .toRequestBody("application/json; charset=utf-8".toMediaType())
                val loginReq = Request.Builder().url("$base/api/auth/login").post(loginBody).build()
                val token: String = http.newCall(loginReq).execute().use { resp ->
                    val txt = resp.body?.string().orEmpty()
                    val j = try { JSONObject(txt) } catch (_: Throwable) { JSONObject() }
                    if (!resp.isSuccessful || j.optString("token").isBlank()) {
                        throw IllegalStateException(j.optString("error").ifBlank { "Đăng nhập thất bại (HTTP ${resp.code})" })
                    }
                    j.getString("token")
                }

                val listReq = Request.Builder()
                    .url("$base/api/agents")
                    .header("Authorization", "Bearer $token")
                    .get()
                    .build()
                val found = mutableListOf<PrimaryAgentItem>()
                http.newCall(listReq).execute().use { resp ->
                    val txt = resp.body?.string().orEmpty()
                    val j = try { JSONObject(txt) } catch (_: Throwable) { JSONObject() }
                    if (!resp.isSuccessful) throw IllegalStateException(j.optString("error").ifBlank { "Không tải được danh sách Agent (HTTP ${resp.code})" })
                    val arr = j.optJSONArray("agents")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val a = arr.getJSONObject(i)
                            if (a.optString("agentType", "primary") == "extended") continue
                            found.add(
                                PrimaryAgentItem(
                                    id = a.optString("id"),
                                    name = a.optString("name", a.optString("id")),
                                    platform = a.optString("platform", "pc"),
                                    online = a.optBoolean("online", false)
                                )
                            )
                        }
                    }
                }

                tempJwtToken = token
                AgentEventLog.log("info", "agents_loaded", "Đã tải ${found.size} Agent A của tài khoản $username")
                runOnUiThread {
                    primaryAgents.clear()
                    primaryAgents.addAll(found)
                    parentAdapter.notifyDataSetChanged()
                    if (found.isNotEmpty()) {
                        etParentId.setText(found[0].id)
                        Toast.makeText(this, "Đã tải ${found.size} Agent A! Hãy chọn Agent A và bấm Gắn & Kết nối.", Toast.LENGTH_LONG).show()
                    } else {
                        Toast.makeText(this, "Tài khoản chưa có Primary Agent A nào. Hãy ghép nối PC Agent A trước.", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (t: Throwable) {
                AgentEventLog.log("error", "login_err", t.message ?: "Lỗi tải danh sách Agent")
                runOnUiThread {
                    Toast.makeText(this, "Lỗi: ${t.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun pairAndBindToSelectedAgentA() {
        val selected = spinnerParent.selectedItem as? PrimaryAgentItem
        val parentId = (selected?.id ?: etParentId.text.toString().trim())
        val parentName = selected?.name ?: parentId
        val devName = etName.text.toString().trim().ifEmpty { "Android Extended" }
        val base = portalBaseUrl()
        val wsFallback = etServer.text.toString().trim().ifEmpty { AgentConfig.DEFAULT_WS_URL }

        if (parentId.isBlank()) {
            Toast.makeText(this, "Hãy bấm 'Đăng nhập & Tải danh sách Agent A' để chọn Agent A trước!", Toast.LENGTH_LONG).show()
            return
        }

        io.execute {
            try {
                val plainKey: String
                val returnedWs: String
                val jwt = tempJwtToken

                if (jwt.isNotBlank()) {
                    val body = JSONObject()
                        .put("name", devName)
                        .put("agentType", "extended")
                        .put("parentAgentId", parentId)
                        .toString()
                        .toRequestBody("application/json; charset=utf-8".toMediaType())
                    val req = Request.Builder()
                        .url("$base/api/agent-keys")
                        .header("Authorization", "Bearer $jwt")
                        .post(body)
                        .build()
                    val pairRes = http.newCall(req).execute().use { resp ->
                        val txt = resp.body?.string().orEmpty()
                        val j = try { JSONObject(txt) } catch (_: Throwable) { JSONObject() }
                        if (!resp.isSuccessful || j.optString("plainKey").isBlank()) {
                            throw IllegalStateException(j.optString("error").ifBlank { "Tạo Agent Key thất bại (HTTP ${resp.code})" })
                        }
                        j
                    }
                    plainKey = pairRes.getString("plainKey")
                    returnedWs = pairRes.optString("wsUrl").ifBlank { wsFallback }
                    // Revoke temporary JWT right away
                    try {
                        http.newCall(
                            Request.Builder()
                                .url("$base/api/auth/logout")
                                .header("Authorization", "Bearer $jwt")
                                .post("{}".toRequestBody("application/json".toMediaType()))
                                .build()
                        ).execute().close()
                    } catch (_: Throwable) {}
                    tempJwtToken = ""
                } else {
                    val username = etUser.text.toString().trim()
                    val password = etPass.text.toString()
                    if (username.isEmpty() || password.isEmpty()) {
                        throw IllegalStateException("Vui lòng nhập tài khoản & mật khẩu để ghép nối.")
                    }
                    val body = JSONObject()
                        .put("username", username)
                        .put("password", password)
                        .put("name", devName)
                        .put("agentType", "extended")
                        .put("parentAgentId", parentId)
                        .toString()
                        .toRequestBody("application/json; charset=utf-8".toMediaType())
                    val req = Request.Builder().url("$base/api/agent-keys/pair").post(body).build()
                    val pairRes = http.newCall(req).execute().use { resp ->
                        val txt = resp.body?.string().orEmpty()
                        val j = try { JSONObject(txt) } catch (_: Throwable) { JSONObject() }
                        if (!resp.isSuccessful || j.optString("plainKey").isBlank()) {
                            throw IllegalStateException(j.optString("error").ifBlank { "Ghép nối thất bại (HTTP ${resp.code})" })
                        }
                        j
                    }
                    plainKey = pairRes.getString("plainKey")
                    returnedWs = pairRes.optString("wsUrl").ifBlank { wsFallback }
                }

                AgentConfig.save(
                    this,
                    AgentSettings(
                        serverUrl = returnedWs,
                        portalUrl = base,
                        agentKey = plainKey,
                        agentName = devName,
                        workspaceDir = etWorkspace.text.toString(),
                        parentAgentId = parentId,
                        parentAgentName = parentName
                    )
                )
                AgentEventLog.log("info", "bound", "Đã gắn thiết bị B ($devName) vào Agent A ($parentName)")
                runOnUiThread {
                    etPass.setText("")
                    etKey.setText(plainKey)
                    etServer.setText(returnedWs)
                    etParentId.setText(parentId)
                    startAgentService(AgentForegroundService.ACTION_RECONNECT)
                    Toast.makeText(this, "Đã gắn vào Agent A: $parentName!", Toast.LENGTH_LONG).show()
                }
            } catch (t: Throwable) {
                AgentEventLog.log("error", "bind_err", t.message ?: "Lỗi gắn vào Agent A")
                runOnUiThread {
                    Toast.makeText(this, "Lỗi: ${t.message}", Toast.LENGTH_LONG).show()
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
