package info.hotrogiaiphapso.myai.extended

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

class UsbOtgTool(private val context: Context) {

    companion object {
        const val ACTION_USB_PERMISSION = "info.hotrogiaiphapso.myai.extended.USB_PERMISSION"
    }

    private fun usbManager(): UsbManager {
        return context.getSystemService(Context.USB_SERVICE) as? UsbManager
            ?: throw IllegalStateException("Thiết bị không hỗ trợ USB OTG Host.")
    }

    private fun findDevice(um: UsbManager, deviceName: String?): UsbDevice {
        val map = um.deviceList
        if (map.isEmpty()) throw IllegalStateException("Chưa có thiết bị USB OTG nào cắm vào điện thoại.")
        if (deviceName.isNullOrBlank()) return map.values.first()
        return map[deviceName]
            ?: map.values.firstOrNull {
                it.deviceName.equals(deviceName, ignoreCase = true) ||
                    (it.productName ?: "").contains(deviceName, ignoreCase = true)
            }
            ?: throw IllegalArgumentException("Không tìm thấy thiết bị USB OTG: $deviceName")
    }

    fun listDevices(): JSONObject {
        val um = usbManager()
        val arr = JSONArray()
        for ((name, dev) in um.deviceList) {
            val ifaces = JSONArray()
            for (i in 0 until dev.interfaceCount) {
                val intf = dev.getInterface(i)
                ifaces.put(
                    JSONObject()
                        .put("id", intf.id)
                        .put("class", intf.interfaceClass)
                        .put("subclass", intf.interfaceSubclass)
                        .put("protocol", intf.interfaceProtocol)
                        .put("endpointCount", intf.endpointCount)
                )
            }
            arr.put(
                JSONObject()
                    .put("deviceName", name)
                    .put("vendorId", dev.vendorId)
                    .put("productId", dev.productId)
                    .put("vendorHex", String.format("0x%04X", dev.vendorId))
                    .put("productHex", String.format("0x%04X", dev.productId))
                    .put("manufacturerName", dev.manufacturerName ?: "")
                    .put("productName", dev.productName ?: "")
                    .put("deviceClass", dev.deviceClass)
                    .put("interfaceCount", dev.interfaceCount)
                    .put("interfaces", ifaces)
                    .put("hasPermission", um.hasPermission(dev))
            )
        }
        return JSONObject().put("devices", arr).put("count", arr.length())
    }

    fun requestPermission(deviceName: String?): JSONObject {
        val um = usbManager()
        val dev = findDevice(um, deviceName)
        if (um.hasPermission(dev)) {
            return JSONObject().put("deviceName", dev.deviceName).put("granted", true)
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pi = PendingIntent.getBroadcast(context, 0, Intent(ACTION_USB_PERMISSION), flags)
        um.requestPermission(dev, pi)
        AgentEventLog.log("info", "usb_otg", "Đã gửi hộp thoại xin quyền USB cho ${dev.deviceName}")
        return JSONObject()
            .put("deviceName", dev.deviceName)
            .put("granted", false)
            .put("message", "Đã hiển thị hộp thoại xác nhận USB trên màn hình điện thoại — hãy bấm OK rồi gọi lại.")
    }

    private fun hexToBytes(hex: String): ByteArray {
        val clean = hex.replace(Regex("\\s+"), "")
        if (clean.length % 2 != 0) throw IllegalArgumentException("Chuỗi Hex phải có số ký tự chẵn.")
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            out[i] = clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    private fun bytesToHex(bytes: ByteArray, len: Int): String {
        val sb = StringBuilder(len * 2)
        for (i in 0 until len) {
            sb.append(String.format("%02x", bytes[i]))
        }
        return sb.toString()
    }

    fun sendCommand(params: JSONObject): JSONObject {
        val um = usbManager()
        val dev = findDevice(um, params.optString("deviceName"))
        if (!um.hasPermission(dev)) {
            requestPermission(dev.deviceName)
            throw SecurityException("Chưa có quyền truy cập USB ${dev.deviceName}. Đã bật hộp thoại xin quyền trên màn hình Android.")
        }

        val payload = if (params.has("dataHex") && params.optString("dataHex").isNotBlank()) {
            hexToBytes(params.optString("dataHex"))
        } else {
            params.optString("dataText", "").toByteArray(Charsets.UTF_8)
        }
        val readTimeoutMs = params.optInt("readTimeoutMs", 1500).coerceIn(100, 10000)

        var chosenInterface = dev.getInterface(0)
        var outEp: UsbEndpoint? = null
        var inEp: UsbEndpoint? = null

        for (i in 0 until dev.interfaceCount) {
            val intf = dev.getInterface(i)
            var foundOut: UsbEndpoint? = null
            var foundIn: UsbEndpoint? = null
            for (e in 0 until intf.endpointCount) {
                val ep = intf.getEndpoint(e)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK || ep.type == UsbConstants.USB_ENDPOINT_XFER_INT) {
                    if (ep.direction == UsbConstants.USB_DIR_OUT && foundOut == null) foundOut = ep
                    if (ep.direction == UsbConstants.USB_DIR_IN && foundIn == null) foundIn = ep
                }
            }
            if (foundOut != null || foundIn != null) {
                chosenInterface = intf
                outEp = foundOut
                inEp = foundIn
                if (foundOut != null && foundIn != null) break
            }
        }

        val conn = um.openDevice(dev) ?: throw IllegalStateException("Không mở được kết nối tới USB ${dev.deviceName}")
        try {
            if (!conn.claimInterface(chosenInterface, true)) {
                throw IllegalStateException("Không chiếm được quyền giao diện USB #${chosenInterface.id}")
            }
            var written = 0
            if (payload.isNotEmpty() && outEp != null) {
                written = conn.bulkTransfer(outEp, payload, payload.size, 3000)
                if (written < 0) throw IllegalStateException("Gửi dữ liệu USB OTG thất bại (bulkTransfer=$written).")
            }
            val readBuf = ByteArray(4096)
            val bytesRead = if (inEp != null) {
                conn.bulkTransfer(inEp, readBuf, readBuf.size, readTimeoutMs).coerceAtLeast(0)
            } else {
                0
            }
            AgentEventLog.log("info", "usb_otg_send", "${dev.deviceName}: gửi ${written}B, nhận ${bytesRead}B")
            return JSONObject()
                .put("deviceName", dev.deviceName)
                .put("interfaceId", chosenInterface.id)
                .put("bytesWritten", written)
                .put("bytesRead", bytesRead)
                .put("responseHex", bytesToHex(readBuf, bytesRead))
                .put("responseText", String(readBuf, 0, bytesRead, Charsets.UTF_8))
        } finally {
            try { conn.releaseInterface(chosenInterface) } catch (_: Throwable) {}
            try { conn.close() } catch (_: Throwable) {}
        }
    }
}
