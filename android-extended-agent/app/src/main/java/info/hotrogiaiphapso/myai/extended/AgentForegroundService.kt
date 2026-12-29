package info.hotrogiaiphapso.myai.extended

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class AgentForegroundService : Service() {

    companion object {
        const val ACTION_START = "info.hotrogiaiphapso.myai.extended.START"
        const val ACTION_RECONNECT = "info.hotrogiaiphapso.myai.extended.RECONNECT"
        const val ACTION_STOP = "info.hotrogiaiphapso.myai.extended.STOP"
        private const val CHANNEL_ID = "myai_extended_channel"
        private const val NOTIF_ID = 43125
    }

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()

    private lateinit var dispatcher: ExtendedRpcDispatcher
    private val rpcExecutor = Executors.newCachedThreadPool()
    private val scheduler: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private val destroyed = AtomicBoolean(false)

    @Volatile
    private var currentWs: WebSocket? = null

    @Volatile
    private var backoffMs: Long = 2000L

    override fun onCreate() {
        super.onCreate()
        dispatcher = ExtendedRpcDispatcher(applicationContext, httpClient)
        createNotificationChannel()
        startForegroundSafe("Đang khởi động MyAI Extended v${BuildConfig.AGENT_VERSION} (${BuildConfig.BUILD_COMMIT})...")
        scheduler.scheduleAtFixedRate(::sendHeartbeat, 20, 20, TimeUnit.SECONDS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                destroyed.set(true)
                closeSocket()
                AgentEventLog.updateStatus("offline", "Đã dừng dịch vụ", "")
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_RECONNECT -> {
                backoffMs = 1500L
                closeSocket()
                connectNow()
            }
            else -> {
                if (currentWs == null) connectNow()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        destroyed.set(true)
        closeSocket()
        scheduler.shutdownNow()
        rpcExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ch = NotificationChannel(
            CHANNEL_ID,
            "MyAI Extended Agent",
            NotificationManager.IMPORTANCE_LOW
        )
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java)
        val pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setContentTitle("MyAI Extended v${BuildConfig.AGENT_VERSION} (${BuildConfig.BUILD_COMMIT})")
            .setContentText(text)
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
    }

    private fun startForegroundSafe(text: String) {
        val notif = buildNotification(text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            var fgType = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            if (hasCam) fgType = fgType or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
            startForeground(NOTIF_ID, notif, fgType)
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    private fun updateNotification(text: String) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_ID, buildNotification(text))
        } catch (_: Throwable) {
        }
    }

    private fun closeSocket() {
        val ws = currentWs
        currentWs = null
        try {
            ws?.close(1000, "reconnect")
        } catch (_: Throwable) {
        }
    }

    private fun scheduleReconnect() {
        if (destroyed.get()) return
        val delay = backoffMs
        backoffMs = (backoffMs * 16 / 10).coerceAtMost(20_000L)
        scheduler.schedule({ if (!destroyed.get()) connectNow() }, delay, TimeUnit.MILLISECONDS)
    }

    private fun connectNow() {
        if (destroyed.get()) return
        val cfg = AgentConfig.load(applicationContext)
        if (cfg.agentKey.isBlank() || cfg.serverUrl.isBlank()) {
            AgentEventLog.updateStatus("unpaired", "Chưa có Agent Key — hãy ghép nối tài khoản", "")
            updateNotification("Chưa ghép nối Agent Key")
            return
        }

        closeSocket()
        AgentEventLog.updateStatus("connecting", "Đang kết nối ${cfg.serverUrl}...")
        updateNotification("Đang kết nối...")

        val req = Request.Builder().url(cfg.serverUrl).build()
        currentWs = httpClient.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                backoffMs = 2000L
                val caps = JSONArray()
                    .put("files")
                    .put("browser")
                    .put("camera")
                    .put("usb_otg")
                    .put("shell")
                val metrics = JSONObject()
                dispatcher.fileTools.getBatteryPercent()?.let { metrics.put("batteryPercent", it) }
                val mem = dispatcher.fileTools.getMemoryMetrics()
                if (mem.has("usedPercent")) metrics.put("memoryPercent", mem.optInt("usedPercent"))

                val hello = JSONObject()
                    .put("type", "hello")
                    .put("agentKey", cfg.agentKey)
                    .put("agentType", "extended")
                    .put("parentAgentId", cfg.parentAgentId)
                    .put("capabilities", caps)
                    .put("name", cfg.agentName)
                    .put("hostname", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                    .put("platform", "android")
                    .put("arch", Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64")
                    .put("osRelease", "Android ${Build.VERSION.RELEASE}")
                    .put("user", "android")
                    .put("defaultCwd", dispatcher.fileTools.workspaceRoot().absolutePath)
                    .put("agentVersion", BuildConfig.AGENT_VERSION)
                    .put("buildCommit", BuildConfig.BUILD_COMMIT)
                    .put("metrics", metrics)
                webSocket.send(hello.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val msg = JSONObject(text)
                    when (msg.optString("type")) {
                        "hello_ack" -> {
                            val aid = msg.optString("agentId")
                            val targetLabel = cfg.parentAgentName.ifBlank { cfg.parentAgentId.ifBlank { "Server" } }
                            AgentEventLog.updateStatus("online", "Online • Gắn vào Agent A: $targetLabel", aid)
                            AgentEventLog.log("info", "connected", "Đã kết nối & gắn vào Agent A ($targetLabel) [v${BuildConfig.AGENT_VERSION}-${BuildConfig.BUILD_COMMIT}]")
                            updateNotification("Online • Gắn vào $targetLabel")
                        }
                        "auth_error" -> {
                            val err = msg.optString("error", "Agent Key không hợp lệ")
                            AgentEventLog.updateStatus("offline", err, "")
                            AgentEventLog.log("error", "auth_error", err)
                            updateNotification("Lỗi xác thực: $err")
                        }
                        "rpc_req" -> {
                            val reqId = msg.optString("reqId")
                            val method = msg.optString("method")
                            val params = msg.optJSONObject("params") ?: JSONObject()
                            rpcExecutor.execute {
                                handleRpc(webSocket, reqId, method, params)
                            }
                        }
                    }
                } catch (t: Throwable) {
                    AgentEventLog.log("error", "ws_parse", t.message ?: "Parse error")
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (currentWs === webSocket) currentWs = null
                val reason = t.message ?: "Mất kết nối mạng"
                AgentEventLog.updateStatus("offline", "Mất kết nối: $reason")
                AgentEventLog.log("warn", "disconnected", "$reason — tự nối lại sau ${backoffMs / 1000}s")
                updateNotification("Mất kết nối — đang tự nối lại...")
                scheduleReconnect()
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (currentWs === webSocket) currentWs = null
                if (code != 4001 && code != 4003 && !destroyed.get()) {
                    AgentEventLog.updateStatus("offline", "Đã đóng kết nối ($code)")
                    scheduleReconnect()
                }
            }
        })
    }

    private fun handleRpc(ws: WebSocket, reqId: String, method: String, params: JSONObject) {
        try {
            val data = dispatcher.dispatch(method, params)
            val res = JSONObject()
                .put("type", "rpc_res")
                .put("reqId", reqId)
                .put("ok", true)
                .put("data", data)
            ws.send(res.toString())
        } catch (t: Throwable) {
            AgentEventLog.log("warn", "rpc_err", "$method: ${t.message}")
            val res = JSONObject()
                .put("type", "rpc_res")
                .put("reqId", reqId)
                .put("ok", false)
                .put("error", t.message ?: "Lỗi thực thi trên Android Extended Agent")
                .put("statusCode", 400)
            ws.send(res.toString())
        }
    }

    private fun sendHeartbeat() {
        val ws = currentWs ?: return
        try {
            val metrics = JSONObject()
            dispatcher.fileTools.getBatteryPercent()?.let { metrics.put("batteryPercent", it) }
            val mem = dispatcher.fileTools.getMemoryMetrics()
            if (mem.has("usedPercent")) metrics.put("memoryPercent", mem.optInt("usedPercent"))
            ws.send(JSONObject().put("type", "heartbeat").put("metrics", metrics).toString())
        } catch (_: Throwable) {
        }
    }
}
