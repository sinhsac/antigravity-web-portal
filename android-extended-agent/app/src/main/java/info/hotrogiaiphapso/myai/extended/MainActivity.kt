package info.hotrogiaiphapso.myai.extended

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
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
    private val uiHandler = Handler(Looper.getMainLooper())

    // Colors (Crisp Light Palette)
    private val cBg = Color.parseColor("#F4F7FB")
    private val cSurface = Color.parseColor("#FFFFFF")
    private val cBorder = Color.parseColor("#E2E8F0")
    private val cText = Color.parseColor("#0F172A")
    private val cMuted = Color.parseColor("#64748B")
    private val cPrimary = Color.parseColor("#2563EB")
    private val cSecondaryBg = Color.parseColor("#F1F5F9")
    private val cDangerBg = Color.parseColor("#FEE2E2")
    private val cDangerText = Color.parseColor("#B91C1C")
    private val cGreenBg = Color.parseColor("#DCFCE7")
    private val cGreenText = Color.parseColor("#166534")
    private val cAmberBg = Color.parseColor("#FEF3C7")
    private val cAmberText = Color.parseColor("#92400E")

    private lateinit var topStatusPill: TextView
    private lateinit var homeStatusTitle: TextView
    private lateinit var homeStatusSub: TextView
    private lateinit var homeWorkspacePath: TextView
    private lateinit var homePermSummary: TextView
    private lateinit var otgInfoView: TextView
    private lateinit var logsView: TextView

    private lateinit var etUser: EditText
    private lateinit var etPass: EditText
    private lateinit var spinnerParent: Spinner
    private lateinit var etName: EditText
    private lateinit var etServer: EditText
    private lateinit var etKey: EditText
    private lateinit var etParentId: EditText
    private lateinit var etWorkspaceCfg: EditText
    private lateinit var etBrowserUrl: EditText
    private var webView: WebView? = null

    private val tabViews = mutableListOf<View>()
    private val navButtons = mutableListOf<TextView>()
    private var activeTab = 0

    private val primaryAgents = mutableListOf<PrimaryAgentItem>()
    private lateinit var parentAdapter: ArrayAdapter<PrimaryAgentItem>
    private var tempJwtToken: String = ""

    private var lastRenderedStatusKey: String = ""
    private var lastRenderedLogs: String = ""
    private var uiRefreshPending = false

    private val coalescedRefresh = Runnable {
        uiRefreshPending = false
        refreshUiNow()
    }

    private val logListener: () -> Unit = {
        uiHandler.post {
            if (!uiRefreshPending) {
                uiRefreshPending = true
                uiHandler.postDelayed(coalescedRefresh, 120)
            }
        }
    }

    // Native Android System Folder Picker (Storage Access Framework)
    private val folderPickerLauncher = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            )
        } catch (_: Throwable) {
        }
        val resolved = resolveTreeUriToPath(uri)
        if (resolved != null) {
            applyWorkspacePath(resolved, reconnect = true)
            Toast.makeText(this, "Đã chọn Workspace: $resolved", Toast.LENGTH_LONG).show()
        } else {
            Toast.makeText(this, "Không ánh xạ được đường dẫn thư mục này. Hãy chọn thư mục trong Bộ nhớ trong (Internal Storage).", Toast.LENGTH_LONG).show()
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun roundedBg(fill: Int, strokeColor: Int = Color.TRANSPARENT, strokeDp: Int = 0, radiusDp: Int = 14): GradientDrawable {
        return GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeDp > 0) setStroke(dp(strokeDp), strokeColor)
        }
    }

    private fun makeCard(): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg(cSurface, cBorder, 1, 14)
            setPadding(dp(16), dp(14), dp(16), dp(16))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
        }
    }

    private fun makeTitle(text: String) = TextView(this).apply {
        this.text = text
        textSize = 15f
        setTextColor(cText)
        setTypeface(null, Typeface.BOLD)
        setPadding(0, 0, 0, dp(8))
    }

    private fun makeLabel(text: String) = TextView(this).apply {
        this.text = text
        textSize = 12.5f
        setTextColor(cMuted)
        setTypeface(null, Typeface.BOLD)
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun makeInput(hint: String, value: String = "", isPassword: Boolean = false) = EditText(this).apply {
        this.hint = hint
        setText(value)
        setTextColor(cText)
        setHintTextColor(Color.parseColor("#94A3B8"))
        textSize = 14f
        background = roundedBg(Color.parseColor("#F8FAFC"), cBorder, 1, 10)
        setPadding(dp(12), dp(10), dp(12), dp(10))
        if (isPassword) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(8) }
    }

    private fun makeBtn(label: String, primary: Boolean = true, danger: Boolean = false, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            stateListAnimator = null
            when {
                danger -> {
                    background = roundedBg(cDangerBg, Color.parseColor("#FECACA"), 1, 10)
                    setTextColor(cDangerText)
                }
                primary -> {
                    background = roundedBg(cPrimary, Color.TRANSPARENT, 0, 10)
                    setTextColor(Color.WHITE)
                }
                else -> {
                    background = roundedBg(cSecondaryBg, cBorder, 1, 10)
                    setTextColor(cText)
                }
            }
            setPadding(dp(12), dp(8), dp(12), dp(8))
            minimumHeight = dp(42)
            setOnClickListener { onClick() }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO)
        super.onCreate(savedInstanceState)

        val cfg = AgentConfig.load(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(cBg)
        }

        // === TOP APP BAR (Light, Clean) ===
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(cSurface)
            setPadding(dp(16), dp(12), dp(16), dp(12))
        }
        val brandCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        brandCol.addView(TextView(this).apply {
            text = "MyAI Extended"
            textSize = 17f
            setTextColor(cText)
            setTypeface(null, Typeface.BOLD)
        })
        brandCol.addView(TextView(this).apply {
            text = "v${BuildConfig.AGENT_VERSION} • ${BuildConfig.BUILD_COMMIT}"
            textSize = 11.5f
            setTextColor(cMuted)
        })
        topStatusPill = TextView(this).apply {
            text = "● OFFLINE"
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            background = roundedBg(cDangerBg, Color.TRANSPARENT, 0, 99)
            setTextColor(cDangerText)
        }
        topBar.addView(brandCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        topBar.addView(topStatusPill)
        root.addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        // Thin divider
        root.addView(View(this).apply { setBackgroundColor(cBorder) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))

        // === MAIN CONTENT CONTAINER (Switched by Bottom Menu Bar) ===
        val contentFrame = FrameLayout(this)
        root.addView(contentFrame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        // ---------- TAB 0: HOME (Status + Workspace Picker + Permissions & USB OTG) ----------
        val tabHomeScroll = ScrollView(this).apply { isFillViewport = true }
        val homeCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(20))
        }
        tabHomeScroll.addView(homeCol)

        // Card 1: Connection Status
        val statusCard = makeCard()
        statusCard.addView(makeTitle("Trạng thái kết nối với Agent A"))
        homeStatusTitle = TextView(this).apply {
            text = "Chưa kết nối"
            textSize = 15f
            setTypeface(null, Typeface.BOLD)
            setTextColor(cText)
        }
        homeStatusSub = TextView(this).apply {
            text = "Vào tab ⚙ Cấu hình để chọn Agent A và kết nối."
            textSize = 12.5f
            setTextColor(cMuted)
            setPadding(0, dp(4), 0, dp(12))
        }
        statusCard.addView(homeStatusTitle)
        statusCard.addView(homeStatusSub)

        val stBtnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnRecon = makeBtn("↻ Kết nối lại", primary = true) {
            startAgentService(AgentForegroundService.ACTION_RECONNECT)
        }
        val btnGoCfg = makeBtn("⚙ Cấu hình", primary = false) { switchTab(1) }
        val btnStop = makeBtn("⏹ Dừng", primary = false, danger = true) {
            startAgentService(AgentForegroundService.ACTION_STOP)
        }
        stBtnRow.addView(btnRecon, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f).apply { marginEnd = dp(6) })
        stBtnRow.addView(btnGoCfg, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        stBtnRow.addView(btnStop, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.8f))
        statusCard.addView(stBtnRow)
        homeCol.addView(statusCard)

        // Card 2: Workspace Selector (with native Folder Picker Button!)
        val wsCard = makeCard()
        wsCard.addView(makeTitle("📂 Thư mục Workspace trên điện thoại"))
        wsCard.addView(TextView(this).apply {
            text = "Agent A sẽ đọc/ghi file, lưu ảnh Camera & WebView vào thư mục này:"
            textSize = 12.5f
            setTextColor(cMuted)
            setPadding(0, 0, 0, dp(8))
        })
        homeWorkspacePath = TextView(this).apply {
            text = cfg.workspaceDir
            typeface = Typeface.MONOSPACE
            textSize = 12f
            setTextColor(cText)
            background = roundedBg(Color.parseColor("#F8FAFC"), cBorder, 1, 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        wsCard.addView(homeWorkspacePath, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10)
        })

        val btnPickFolder = makeBtn("📂 Chọn thư mục Workspace trên máy", primary = true) {
            try {
                folderPickerLauncher.launch(null)
            } catch (t: Throwable) {
                Toast.makeText(this, "Không mở được trình chọn thư mục: ${t.message}", Toast.LENGTH_LONG).show()
            }
        }
        wsCard.addView(btnPickFolder, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })

        val presetRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val p1 = makeBtn("MyAI-Workspace", primary = false) {
            applyWorkspacePath(File(Environment.getExternalStorageDirectory(), "MyAI-Workspace").absolutePath, true)
        }
        val p2 = makeBtn("Download", primary = false) {
            applyWorkspacePath(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).absolutePath, true)
        }
        val p3 = makeBtn("DCIM", primary = false) {
            applyWorkspacePath(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM).absolutePath, true)
        }
        presetRow.addView(p1, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.3f).apply { marginEnd = dp(6) })
        presetRow.addView(p2, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        presetRow.addView(p3, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.8f))
        wsCard.addView(presetRow)
        homeCol.addView(wsCard)

        // Card 3: Permissions & USB OTG
        val permCard = makeCard()
        permCard.addView(makeTitle("🔌 Quyền thiết bị & USB OTG"))
        homePermSummary = TextView(this).apply {
            textSize = 12.5f
            setTextColor(cMuted)
            setPadding(0, 0, 0, dp(10))
        }
        permCard.addView(homePermSummary)

        val permRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val bPerm = makeBtn("Camera / TB", primary = false) { requestRuntimePermissions() }
        val bAllFiles = makeBtn("All Files", primary = false) { requestAllFilesAccess() }
        val bOtg = makeBtn("🔌 Quét OTG", primary = true) { scanUsbOtg() }
        permRow.addView(bPerm, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        permRow.addView(bAllFiles, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) })
        permRow.addView(bOtg, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        permCard.addView(permRow)

        otgInfoView = TextView(this).apply {
            text = "USB OTG: Bấm 'Quét OTG' sau khi cắm thiết bị vào cổng USB-C / OTG."
            textSize = 12f
            setTextColor(cText)
            background = roundedBg(Color.parseColor("#F8FAFC"), cBorder, 1, 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        permCard.addView(otgInfoView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(10)
        })
        homeCol.addView(permCard)

        // ---------- TAB 1: CONFIG (Dedicated Screen for Pairing & Settings) ----------
        val tabCfgScroll = ScrollView(this).apply { isFillViewport = true; visibility = View.GONE }
        val cfgCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(24))
        }
        tabCfgScroll.addView(cfgCol)

        val pairCard = makeCard()
        pairCard.addView(makeTitle("🔐 Bước 1: Đăng nhập & Chọn Agent A"))
        pairCard.addView(makeLabel("Tài khoản hotrogiaiphapso.info (user hoặc admin)"))
        etUser = makeInput("Tên đăng nhập")
        pairCard.addView(etUser)
        pairCard.addView(makeLabel("Mật khẩu"))
        etPass = makeInput("••••••••", isPassword = true)
        pairCard.addView(etPass)
        pairCard.addView(
            makeBtn("🔍 Đăng nhập & Tải danh sách Agent A", primary = false) { loginAndLoadPrimaryAgents() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
        )

        pairCard.addView(makeLabel("Chọn 1 Agent chính (Agent A) muốn gắn thiết bị này vào:"))
        spinnerParent = Spinner(this).apply {
            background = roundedBg(Color.parseColor("#F8FAFC"), cBorder, 1, 10)
            setPadding(dp(8), dp(6), dp(8), dp(6))
        }
        parentAdapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, primaryAgents)
        spinnerParent.adapter = parentAdapter
        if (cfg.parentAgentId.isNotBlank()) {
            primaryAgents.add(PrimaryAgentItem(cfg.parentAgentId, cfg.parentAgentName.ifBlank { cfg.parentAgentId }, "đã lưu", true))
            parentAdapter.notifyDataSetChanged()
        }
        pairCard.addView(spinnerParent, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })

        pairCard.addView(makeLabel("Tên hiển thị điện thoại này (Thiết bị B)"))
        etName = makeInput("VD: Samsung S24 / Pixel OTG", cfg.agentName)
        pairCard.addView(etName)

        pairCard.addView(
            makeBtn("🔗 Gắn & Kết nối vào Agent A đã chọn", primary = true) { pairAndBindToSelectedAgentA() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(4) }
        )
        cfgCol.addView(pairCard)

        val advCard = makeCard()
        advCard.addView(makeTitle("⚙ Cấu hình nâng cao & Đường dẫn thủ công"))
        advCard.addView(makeLabel("Server WebSocket URL"))
        etServer = makeInput(AgentConfig.DEFAULT_WS_URL, cfg.serverUrl)
        advCard.addView(etServer)
        advCard.addView(makeLabel("Agent Key (agyk_...)"))
        etKey = makeInput("Để trống nếu đã ghép nối ở trên", cfg.agentKey, isPassword = true)
        advCard.addView(etKey)
        advCard.addView(makeLabel("Agent A ID (VD: local hoặc remote:...)"))
        etParentId = makeInput("local hoặc remote:...", cfg.parentAgentId)
        advCard.addView(etParentId)
        advCard.addView(makeLabel("Thư mục Workspace"))
        etWorkspaceCfg = makeInput("/storage/emulated/0/MyAI-Workspace", cfg.workspaceDir)
        advCard.addView(etWorkspaceCfg)

        val advBtns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val bPick2 = makeBtn("📂 Chọn thư mục", primary = false) {
            try { folderPickerLauncher.launch(null) } catch (_: Throwable) {}
        }
        val bSaveCfg = makeBtn("💾 Lưu & Kết nối", primary = true) {
            val selectedParent = spinnerParent.selectedItem as? PrimaryAgentItem
            val pid = etParentId.text.toString().trim().ifEmpty { selectedParent?.id ?: "" }
            val pname = if (pid == selectedParent?.id) selectedParent.name else pid
            val wsPath = etWorkspaceCfg.text.toString().trim().ifEmpty { cfg.workspaceDir }
            AgentConfig.save(
                this,
                AgentSettings(
                    serverUrl = etServer.text.toString(),
                    portalUrl = portalBaseUrl(),
                    agentKey = etKey.text.toString(),
                    agentName = etName.text.toString(),
                    workspaceDir = wsPath,
                    parentAgentId = pid,
                    parentAgentName = pname
                )
            )
            homeWorkspacePath.text = wsPath
            startAgentService(AgentForegroundService.ACTION_RECONNECT)
            switchTab(0)
            Toast.makeText(this, "Đã lưu cấu hình & đang kết nối...", Toast.LENGTH_SHORT).show()
        }
        advBtns.addView(bPick2, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        advBtns.addView(bSaveCfg, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f))
        advCard.addView(advBtns)
        cfgCol.addView(advCard)

        // ---------- TAB 2: BROWSER (Dedicated Full-Height WebView) ----------
        val tabBrowserCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setBackgroundColor(cSurface)
        }
        val urlBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(8), dp(10), dp(8))
            setBackgroundColor(cBg)
        }
        etBrowserUrl = makeInput("https://...", "https://myai.hotrogiaiphapso.info").apply {
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) }
        }
        val btnGoUrl = makeBtn("Đi", primary = true) {
            val u = etBrowserUrl.text.toString().trim()
            if (u.startsWith("http://") || u.startsWith("https://")) webView?.loadUrl(u)
        }
        val btnOpenChrome = makeBtn("Chrome", primary = false) {
            val u = etBrowserUrl.text.toString().trim().ifBlank { webView?.url ?: "https://myai.hotrogiaiphapso.info" }
            try {
                BrowserTool(this, FileWorkspaceTools(this), http).openInChromeExternal(u)
            } catch (t: Throwable) {
                Toast.makeText(this, "Không mở được Chrome: ${t.message}", Toast.LENGTH_SHORT).show()
            }
        }
        urlBar.addView(etBrowserUrl)
        urlBar.addView(btnGoUrl, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
        urlBar.addView(btnOpenChrome)
        tabBrowserCol.addView(urlBar)

        try {
            val wv = WebView(this).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, url: String?) {
                        if (!url.isNullOrBlank()) etBrowserUrl.setText(url)
                        BrowserTool.notifyPageFinished()
                    }
                }
                loadUrl("https://myai.hotrogiaiphapso.info")
            }
            webView = wv
            tabBrowserCol.addView(wv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            BrowserTool.attachWebView(wv)
        } catch (t: Throwable) {
            tabBrowserCol.addView(TextView(this).apply {
                text = "WebView không khả dụng (${t.message})."
                setPadding(dp(16), dp(16), dp(16), dp(16))
            })
        }

        // ---------- TAB 3: SHELL CONSOLE & LIVE EVENT LOGS ----------
        val tabLogsCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        val shellRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(8)
            }
        }
        val etShellCmd = makeInput("$ Gõ lệnh shell trong Workspace (VD: ls -la, pwd, uname -a)").apply {
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(6) }
        }
        val btnRunShell = makeBtn(">_ Chạy", primary = true) {
            val cmd = etShellCmd.text.toString().trim()
            if (cmd.isEmpty()) return@makeBtn
            etShellCmd.setText("")
            io.execute {
                try {
                    val res = FileWorkspaceTools(this).execShell(JSONObject().put("command", cmd))
                    val out = listOf(res.optString("stdout").trim(), res.optString("stderr").trim())
                        .filter { it.isNotEmpty() }
                        .joinToString("\n")
                        .ifEmpty { "(không có output)" }
                    AgentEventLog.log("info", "shell", "$ $cmd [exit ${res.optInt("exitCode")}]\n${out.take(1500)}")
                } catch (t: Throwable) {
                    AgentEventLog.log("error", "shell", "$ $cmd -> Lỗi: ${t.message}")
                }
            }
        }
        shellRow.addView(etShellCmd)
        shellRow.addView(btnRunShell)
        tabLogsCol.addView(shellRow)

        val logTop = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        logTop.addView(makeTitle("📋 Shell & Nhật ký hoạt động").apply {
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        logTop.addView(makeBtn("🗑 Xóa", primary = false) { AgentEventLog.clearLogs() })
        tabLogsCol.addView(logTop)

        val logScroll = ScrollView(this).apply {
            background = roundedBg(cSurface, cBorder, 1, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        logsView = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            textSize = 11.5f
            setTextColor(cText)
        }
        logScroll.addView(logsView)
        tabLogsCol.addView(logScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
            topMargin = dp(8)
        })

        // Register all 4 tabs
        tabViews.addAll(listOf(tabHomeScroll, tabCfgScroll, tabBrowserCol, tabLogsCol))
        for (v in tabViews) {
            contentFrame.addView(v, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }

        // === BOTTOM MENU BAR (Clean Light Bar with 4 Tabs) ===
        root.addView(View(this).apply { setBackgroundColor(cBorder) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
        val bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(cSurface)
            setPadding(dp(6), dp(6), dp(6), dp(8))
        }
        val tabDefs = listOf("🏠\nTrang chủ", "⚙\nCấu hình", "🌐\nBrowser", "💻\nShell/Logs")
        tabDefs.forEachIndexed { index, label ->
            val btn = TextView(this).apply {
                text = label
                gravity = Gravity.CENTER
                textSize = 11.5f
                setPadding(dp(4), dp(6), dp(4), dp(6))
                setOnClickListener { switchTab(index) }
            }
            navButtons.add(btn)
            bottomBar.addView(btn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(bottomBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        setContentView(root)
        switchTab(if (cfg.agentKey.isBlank()) 1 else 0)
        AgentEventLog.addListener(logListener)
        refreshUiNow()
        refreshPermissionSummary()

        if (cfg.agentKey.isNotBlank()) {
            startAgentService(AgentForegroundService.ACTION_START)
        }
    }

    override fun onResume() {
        super.onResume()
        refreshPermissionSummary()
        refreshUiNow()
    }

    override fun onDestroy() {
        uiHandler.removeCallbacks(coalescedRefresh)
        AgentEventLog.removeListener(logListener)
        BrowserTool.attachWebView(null)
        try { webView?.destroy() } catch (_: Throwable) {}
        super.onDestroy()
    }

    private fun switchTab(idx: Int) {
        activeTab = idx.coerceIn(0, tabViews.lastIndex)
        tabViews.forEachIndexed { i, v ->
            v.visibility = if (i == activeTab) View.VISIBLE else View.GONE
        }
        navButtons.forEachIndexed { i, b ->
            val sel = i == activeTab
            b.setTextColor(if (sel) cPrimary else cMuted)
            b.setTypeface(null, if (sel) Typeface.BOLD else Typeface.NORMAL)
            b.background = if (sel) roundedBg(Color.parseColor("#EFF6FF"), Color.TRANSPARENT, 0, 10) else null
        }
        if (activeTab == 0) refreshPermissionSummary()
    }

    private fun resolveTreeUriToPath(treeUri: Uri): String? {
        return try {
            val docId = DocumentsContract.getTreeDocumentId(treeUri) ?: return null
            val parts = docId.split(":", limit = 2)
            val vol = parts[0]
            val rel = if (parts.size > 1) parts[1].trimStart('/') else ""
            if (vol.equals("primary", ignoreCase = true)) {
                val base = Environment.getExternalStorageDirectory().absolutePath
                if (rel.isEmpty()) base else "$base/$rel"
            } else {
                val sd = File("/storage/$vol")
                if (sd.exists()) {
                    if (rel.isEmpty()) sd.absolutePath else "${sd.absolutePath}/$rel"
                } else null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun applyWorkspacePath(path: String, reconnect: Boolean) {
        val clean = path.trim()
        if (clean.isEmpty()) return
        val dir = File(clean)
        try { if (!dir.exists()) dir.mkdirs() } catch (_: Throwable) {}
        val cur = AgentConfig.load(this)
        AgentConfig.save(this, cur.copy(workspaceDir = clean))
        homeWorkspacePath.text = clean
        etWorkspaceCfg.setText(clean)
        AgentEventLog.log("info", "workspace", "Đổi Workspace → $clean")
        if (reconnect && cur.agentKey.isNotBlank()) {
            startAgentService(AgentForegroundService.ACTION_RECONNECT)
        }
    }

    private fun refreshPermissionSummary() {
        val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val hasAllFiles = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        }
        val hasNotif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else true
        homePermSummary.text =
            "Camera: ${if (hasCam) "✅ Đã cấp" else "⚠️ Chưa cấp"}  •  " +
                "All Files: ${if (hasAllFiles) "✅ Đã cấp" else "⚠️ Chưa cấp"}  •  " +
                "Thông báo: ${if (hasNotif) "✅" else "⚠️"}"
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
                lines.add("• $prod ($name) — ${if (perm) "✅ Đã cấp quyền" else "⏳ Đang xin quyền"}")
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
                AgentEventLog.log("info", "agents_loaded", "Đã tải ${found.size} Agent A của $username")
                runOnUiThread {
                    primaryAgents.clear()
                    primaryAgents.addAll(found)
                    parentAdapter.notifyDataSetChanged()
                    if (found.isNotEmpty()) {
                        etParentId.setText(found[0].id)
                        Toast.makeText(this, "Đã tải ${found.size} Agent A! Chọn Agent A rồi bấm 'Gắn & Kết nối'.", Toast.LENGTH_LONG).show()
                    } else {
                        Toast.makeText(this, "Chưa có Primary Agent A nào. Hãy ghép nối PC Agent A trước.", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (t: Throwable) {
                AgentEventLog.log("error", "login_err", t.message ?: "Lỗi tải danh sách Agent")
                runOnUiThread { Toast.makeText(this, "Lỗi: ${t.message}", Toast.LENGTH_LONG).show() }
            }
        }
    }

    private fun pairAndBindToSelectedAgentA() {
        val selected = spinnerParent.selectedItem as? PrimaryAgentItem
        val parentId = (selected?.id ?: etParentId.text.toString().trim())
        val parentName = selected?.name ?: parentId
        val devName = etName.text.toString().trim().ifEmpty { "Android Extended" }
        val wsDir = etWorkspaceCfg.text.toString().trim().ifEmpty { AgentConfig.load(this).workspaceDir }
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
                        workspaceDir = wsDir,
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
                    homeWorkspacePath.text = wsDir
                    startAgentService(AgentForegroundService.ACTION_RECONNECT)
                    switchTab(0)
                    Toast.makeText(this, "Đã gắn vào Agent A: $parentName!", Toast.LENGTH_LONG).show()
                }
            } catch (t: Throwable) {
                AgentEventLog.log("error", "bind_err", t.message ?: "Lỗi gắn vào Agent A")
                runOnUiThread { Toast.makeText(this, "Lỗi: ${t.message}", Toast.LENGTH_LONG).show() }
            }
        }
    }

    private fun refreshUiNow() {
        val st = AgentEventLog.connectionStatus
        val detail = AgentEventLog.statusDetail
        val statusKey = "$st|$detail"
        if (statusKey != lastRenderedStatusKey) {
            lastRenderedStatusKey = statusKey
            when (st) {
                "online" -> {
                    topStatusPill.text = "● ONLINE"
                    topStatusPill.background = roundedBg(cGreenBg, Color.TRANSPARENT, 0, 99)
                    topStatusPill.setTextColor(cGreenText)
                    homeStatusTitle.text = "🟢 Đang hoạt động (ONLINE)"
                    homeStatusTitle.setTextColor(cGreenText)
                }
                "connecting" -> {
                    topStatusPill.text = "● ĐANG NỐI"
                    topStatusPill.background = roundedBg(cAmberBg, Color.TRANSPARENT, 0, 99)
                    topStatusPill.setTextColor(cAmberText)
                    homeStatusTitle.text = "🟡 Đang kết nối..."
                    homeStatusTitle.setTextColor(cAmberText)
                }
                else -> {
                    topStatusPill.text = "● OFFLINE"
                    topStatusPill.background = roundedBg(cDangerBg, Color.TRANSPARENT, 0, 99)
                    topStatusPill.setTextColor(cDangerText)
                    homeStatusTitle.text = "🔴 Chưa kết nối (OFFLINE)"
                    homeStatusTitle.setTextColor(cDangerText)
                }
            }
            homeStatusSub.text = detail
        }

        val logsTxt = AgentEventLog.recentText(60)
        if (logsTxt != lastRenderedLogs) {
            lastRenderedLogs = logsTxt
            logsView.text = logsTxt
        }
    }
}
