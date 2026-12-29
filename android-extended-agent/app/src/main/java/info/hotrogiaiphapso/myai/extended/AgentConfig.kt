package info.hotrogiaiphapso.myai.extended

import android.content.Context
import android.os.Build
import android.os.Environment
import java.io.File

data class AgentSettings(
    val serverUrl: String,
    val portalUrl: String,
    val agentKey: String,
    val agentName: String,
    val workspaceDir: String,
    val parentAgentId: String = "",
    val parentAgentName: String = ""
)

object AgentConfig {
    private const val PREFS = "myai_extended_prefs"
    private const val KEY_SERVER = "server_url"
    private const val KEY_PORTAL = "portal_url"
    private const val KEY_AGENT_KEY = "agent_key"
    private const val KEY_NAME = "agent_name"
    private const val KEY_WORKSPACE = "workspace_dir"
    private const val KEY_PARENT_ID = "parent_agent_id"
    private const val KEY_PARENT_NAME = "parent_agent_name"

    const val DEFAULT_WS_URL = "wss://myai.hotrogiaiphapso.info/agent/ws"
    const val DEFAULT_PORTAL_URL = "https://myai.hotrogiaiphapso.info"

    fun defaultWorkspaceDir(context: Context): String {
        val publicWs = File(Environment.getExternalStorageDirectory(), "MyAI-Workspace")
        if (publicWs.exists() || publicWs.mkdirs()) {
            if (publicWs.canWrite()) return publicWs.absolutePath
        }
        val appWs = context.getExternalFilesDir("workspace") ?: File(context.filesDir, "workspace")
        if (!appWs.exists()) appWs.mkdirs()
        return appWs.absolutePath
    }

    fun load(context: Context): AgentSettings {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val defaultName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifEmpty { "Android Extended" }
        val ws = p.getString(KEY_WORKSPACE, null)?.takeIf { it.isNotBlank() } ?: defaultWorkspaceDir(context)
        return AgentSettings(
            serverUrl = p.getString(KEY_SERVER, DEFAULT_WS_URL) ?: DEFAULT_WS_URL,
            portalUrl = p.getString(KEY_PORTAL, DEFAULT_PORTAL_URL) ?: DEFAULT_PORTAL_URL,
            agentKey = p.getString(KEY_AGENT_KEY, "") ?: "",
            agentName = p.getString(KEY_NAME, defaultName) ?: defaultName,
            workspaceDir = ws,
            parentAgentId = p.getString(KEY_PARENT_ID, "") ?: "",
            parentAgentName = p.getString(KEY_PARENT_NAME, "") ?: ""
        )
    }

    fun save(context: Context, settings: AgentSettings) {
        val wsUrl = settings.serverUrl.trim().ifEmpty { DEFAULT_WS_URL }
        val portal = settings.portalUrl.trim().ifEmpty {
            wsUrl.replace("wss://", "https://").replace("ws://", "http://").substringBefore("/agent/ws")
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_SERVER, wsUrl)
            .putString(KEY_PORTAL, portal)
            .putString(KEY_AGENT_KEY, settings.agentKey.trim())
            .putString(KEY_NAME, settings.agentName.trim())
            .putString(KEY_WORKSPACE, settings.workspaceDir.trim().ifEmpty { defaultWorkspaceDir(context) })
            .putString(KEY_PARENT_ID, settings.parentAgentId.trim())
            .putString(KEY_PARENT_NAME, settings.parentAgentName.trim())
            .apply()
    }
}
