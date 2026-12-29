package info.hotrogiaiphapso.myai.extended

import android.content.Context
import okhttp3.OkHttpClient
import org.json.JSONObject

class ExtendedRpcDispatcher(
    context: Context,
    httpClient: OkHttpClient
) {
    val fileTools = FileWorkspaceTools(context)
    private val cameraTool = CameraTool(context, fileTools)
    private val browserTool = BrowserTool(context, fileTools, httpClient)
    private val usbTool = UsbOtgTool(context)

    fun dispatch(method: String, params: JSONObject): Any {
        return when (method) {
            "get_system_info" -> fileTools.getSystemInfo()
            "list_files" -> fileTools.listFiles(params.optString("path"))
            "read_file_preview" -> fileTools.readFilePreview(params.optString("path"))
            "write_file_content" -> fileTools.writeFileContent(params.optString("path"), params.optString("content"))
            "create_file" -> fileTools.createFile(params.optString("dir"), params.optString("name"), params.optString("content"))
            "mkdir_path" -> fileTools.mkdirPath(params.optString("dir"), params.optString("name"))
            "rename_path" -> fileTools.renamePath(params.optString("oldPath"), params.optString("newPath"))
            "delete_path" -> fileTools.deletePath(params.optString("path"))
            "search_files" -> fileTools.searchFiles(params.optString("dir"), params.optString("q"))
            "upload_file" -> fileTools.uploadFile(params.optString("targetDir"), params.optString("filename"), params.optString("dataBase64"))
            "upload_file_chunk" -> fileTools.uploadFileChunk(params)
            "read_file_chunk" -> fileTools.readFileChunk(
                params.optString("path"),
                params.optLong("offset", 0L),
                params.optInt("length", 1048576)
            )
            "exec_shell" -> fileTools.execShell(params)
            "camera_list" -> cameraTool.listCameras()
            "camera_capture" -> cameraTool.capturePhoto(params)
            "browser_list" -> browserTool.listBrowsers()
            "browser_open" -> browserTool.browserOpen(params)
            "browser_navigate" -> browserTool.browserNavigate(params)
            "browser_get_content" -> browserTool.browserGetContent(params)
            "browser_action" -> browserTool.browserAction(params)
            "browser_fetch" -> browserTool.browserFetch(params)
            "browser_eval" -> browserTool.browserEval(params.optString("script"))
            "browser_screenshot" -> browserTool.browserScreenshot(params.optString("url"), params.optString("dir"))
            "usb_otg_list" -> usbTool.listDevices()
            "usb_otg_request_permission" -> usbTool.requestPermission(params.optString("deviceName"))
            "usb_otg_send" -> usbTool.sendCommand(params)
            "get_event_logs" -> JSONObject().put("events", AgentEventLog.recentJson(params.optInt("limit", 100)))
            else -> throw IllegalArgumentException("Unsupported Extended RPC method: $method")
        }
    }
}
