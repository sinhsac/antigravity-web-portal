package info.hotrogiaiphapso.myai.extended

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.CopyOnWriteArrayList

object AgentEventLog {
    data class Entry(
        val ts: String,
        val level: String,
        val action: String,
        val message: String
    )

    private const val MAX_ITEMS = 200
    private val items = ArrayList<Entry>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    @Volatile
    var connectionStatus: String = "offline"

    @Volatile
    var statusDetail: String = "Chưa kết nối"

    @Volatile
    var connectedAgentId: String = ""

    private fun isoNow(): String {
        val df = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        df.timeZone = TimeZone.getTimeZone("UTC")
        return df.format(Date())
    }

    fun updateStatus(status: String, detail: String, agentId: String = connectedAgentId) {
        connectionStatus = status
        statusDetail = detail
        connectedAgentId = agentId
        notifyListeners()
    }

    fun log(level: String, action: String, message: String) {
        synchronized(items) {
            items.add(0, Entry(isoNow(), level, action, message))
            if (items.size > MAX_ITEMS) {
                items.removeAt(items.size - 1)
            }
        }
        notifyListeners()
    }

    fun clearLogs() {
        synchronized(items) {
            items.clear()
        }
        notifyListeners()
    }

    fun recentJson(limit: Int = 100): JSONArray {
        val arr = JSONArray()
        val copy = synchronized(items) { items.take(limit.coerceIn(1, MAX_ITEMS)) }
        for (e in copy) {
            arr.put(
                JSONObject()
                    .put("ts", e.ts)
                    .put("level", e.level)
                    .put("action", e.action)
                    .put("message", e.message)
            )
        }
        return arr
    }

    fun recentText(limit: Int = 60): String {
        val copy = synchronized(items) { items.take(limit) }
        if (copy.isEmpty()) return "Chưa có sự kiện nào."
        return copy.joinToString("\n") { "[${it.ts.substringAfter('T').substringBefore('.')}] [${it.level.uppercase()}] ${it.action}: ${it.message}" }
    }

    fun addListener(fn: () -> Unit) {
        listeners.add(fn)
    }

    fun removeListener(fn: () -> Unit) {
        listeners.remove(fn)
    }

    private fun notifyListeners() {
        for (l in listeners) {
            try {
                l()
            } catch (_: Throwable) {
            }
        }
    }
}
