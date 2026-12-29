package info.hotrogiaiphapso.myai.extended

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.Size
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs

class CameraTool(private val context: Context, private val fileTools: FileWorkspaceTools) {

    private fun pickSizeForPreset(sortedDesc: List<Size>, preset: String): Size {
        if (sortedDesc.isEmpty()) return Size(1280, 720)
        val maxSize = sortedDesc.first()
        val minSize = sortedDesc.last()
        return when (preset.lowercase(Locale.US)) {
            "low", "small", "fast" ->
                sortedDesc.firstOrNull { maxOf(it.width, it.height) <= 960 } ?: minSize
            "medium", "balanced", "default" ->
                sortedDesc.firstOrNull { maxOf(it.width, it.height) <= 1600 }
                    ?: sortedDesc.firstOrNull { maxOf(it.width, it.height) <= 2048 }
                    ?: maxSize
            "high", "hd", "fhd" ->
                sortedDesc.firstOrNull { maxOf(it.width, it.height) <= 2600 }
                    ?: sortedDesc.getOrElse(sortedDesc.size / 3) { maxSize }
            "max", "ultra", "full", "original" -> maxSize
            else -> {
                // Support exact "WxH" like "1920x1080" or "4032x3024"
                val match = Regex("^(\\d{2,5})\\s*[xX*]\\s*(\\d{2,5})$").find(preset.trim())
                if (match != null) {
                    val reqW = match.groupValues[1].toIntOrNull() ?: 1280
                    val reqH = match.groupValues[2].toIntOrNull() ?: 720
                    pickClosestSize(sortedDesc, reqW, reqH)
                } else {
                    sortedDesc.firstOrNull { maxOf(it.width, it.height) <= 1600 } ?: maxSize
                }
            }
        }
    }

    private fun pickClosestSize(sizes: List<Size>, reqW: Int, reqH: Int): Size {
        if (sizes.isEmpty()) return Size(1280, 720)
        val exact = sizes.firstOrNull {
            (it.width == reqW && it.height == reqH) || (it.width == reqH && it.height == reqW)
        }
        if (exact != null) return exact
        val targetPixels = reqW.toLong() * reqH.toLong()
        return sizes.minByOrNull { s ->
            val p = s.width.toLong() * s.height.toLong()
            abs(p - targetPixels) + abs(s.width - reqW) * 500L + abs(s.height - reqH) * 500L
        } ?: sizes.first()
    }

    private fun formatMp(s: Size): Double {
        return Math.round((s.width.toDouble() * s.height.toDouble() / 1_000_000.0) * 10.0) / 10.0
    }

    private fun buildDownscaledPreviewBase64(jpegBytes: ByteArray): Pair<String, Boolean> {
        if (jpegBytes.size <= 1_800_000) {
            return Base64.encodeToString(jpegBytes, Base64.NO_WRAP) to false
        }
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.size, bounds)
            var sample = 1
            while ((bounds.outWidth / sample) > 1280 || (bounds.outHeight / sample) > 1280) {
                sample *= 2
            }
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.size, opts) ?: return "" to false
            val baos = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, 82, baos)
            bmp.recycle()
            Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP) to true
        } catch (_: Throwable) {
            "" to false
        }
    }

    fun listCameras(): JSONObject {
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: throw IllegalStateException("Thiết bị không hỗ trợ CameraManager.")
        val arr = JSONArray()
        for (id in cm.cameraIdList) {
            val chars = cm.getCameraCharacteristics(id)
            val facing = when (chars.get(CameraCharacteristics.LENS_FACING)) {
                CameraCharacteristics.LENS_FACING_FRONT -> "front"
                CameraCharacteristics.LENS_FACING_BACK -> "back"
                else -> "external"
            }
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            val sizes = map?.getOutputSizes(ImageFormat.JPEG)
                ?.toList()
                .orEmpty()
                .sortedByDescending { it.width.toLong() * it.height.toLong() }

            val maxS = sizes.firstOrNull()
            val minS = sizes.lastOrNull()
            val presets = JSONObject()
            for (p in listOf("low", "medium", "high", "max")) {
                val chosen = pickSizeForPreset(sizes, p)
                presets.put(p, "${chosen.width}x${chosen.height} (${formatMp(chosen)}MP)")
            }
            val supportedArr = JSONArray()
            for (s in sizes.take(24)) {
                supportedArr.put("${s.width}x${s.height} (${formatMp(s)}MP)")
            }
            val flashSupported = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true

            val camObj = JSONObject()
                .put("id", id)
                .put("facing", facing)
                .put("flashSupported", flashSupported)
                .put("presets", presets)
                .put("supportedSizes", supportedArr)
                .put("supportedCount", sizes.size)
            if (maxS != null) {
                camObj
                    .put("maxResolution", "${maxS.width}x${maxS.height}")
                    .put("maxWidth", maxS.width)
                    .put("maxHeight", maxS.height)
                    .put("maxMegapixels", formatMp(maxS))
            }
            if (minS != null) {
                camObj.put("minResolution", "${minS.width}x${minS.height}")
            }
            arr.put(camObj)
        }
        return JSONObject()
            .put("cameras", arr)
            .put("count", arr.length())
            .put("qualityPresets", JSONArray().put("low").put("medium").put("high").put("max"))
            .put("note", "Có thể truyền quality = low | medium | high | max hoặc độ phân giải cụ thể như '1920x1080', kèm jpegQuality (1-100).")
    }

    fun capturePhoto(facingPref: String = "back", targetDir: String? = null): JSONObject {
        val params = JSONObject().put("facing", facingPref)
        if (!targetDir.isNullOrBlank()) params.put("dir", targetDir)
        return capturePhoto(params)
    }

    @SuppressLint("MissingPermission")
    fun capturePhoto(params: JSONObject): JSONObject {
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            throw SecurityException("Chưa cấp quyền Camera cho MyAI Extended. Hãy mở ứng dụng trên Android và bấm 'Camera / TB'.")
        }
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: throw IllegalStateException("CameraManager không khả dụng.")

        val facingPref = params.optString("facing", "back").ifBlank { "back" }
        val requestedCamId = params.optString("cameraId", "").trim()
        val qualityPref = params.optString("quality", "medium").ifBlank { "medium" }
        val reqWidth = params.optInt("width", 0)
        val reqHeight = params.optInt("height", 0)
        val flashPref = params.optString("flash", "off").lowercase(Locale.US)
        val targetDir = params.optString("dir", "").ifBlank { null }

        val defaultJpegQ = when (qualityPref.lowercase(Locale.US)) {
            "low", "small", "fast" -> 75
            "high", "hd", "fhd" -> 93
            "max", "ultra", "full", "original" -> 98
            else -> 88
        }
        val jpegQuality = if (params.has("jpegQuality") && !params.isNull("jpegQuality")) {
            params.optInt("jpegQuality", defaultJpegQ).coerceIn(10, 100)
        } else {
            defaultJpegQ
        }

        val desiredFacing = if (facingPref.equals("front", ignoreCase = true)) {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }

        val cameraId = if (requestedCamId.isNotEmpty() && cm.cameraIdList.contains(requestedCamId)) {
            requestedCamId
        } else {
            cm.cameraIdList.firstOrNull { id ->
                cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == desiredFacing
            } ?: cm.cameraIdList.firstOrNull()
                ?: throw IllegalStateException("Không tìm thấy camera nào trên thiết bị.")
        }

        val chars = cm.getCameraCharacteristics(cameraId)
        val flashAvailable = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
        val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
        val sizes = map?.getOutputSizes(ImageFormat.JPEG)
            ?.toList()
            .orEmpty()
            .sortedByDescending { it.width.toLong() * it.height.toLong() }

        val chosenSize: Size = when {
            reqWidth > 0 && reqHeight > 0 -> pickClosestSize(sizes, reqWidth, reqHeight)
            else -> pickSizeForPreset(sizes, qualityPref)
        }

        val thread = HandlerThread("MyAICamera2").apply { start() }
        val handler = Handler(thread.looper)
        val imageBytesRef = AtomicReference<ByteArray?>()
        val errRef = AtomicReference<Throwable?>()
        val doneLatch = CountDownLatch(1)
        val reader = ImageReader.newInstance(chosenSize.width, chosenSize.height, ImageFormat.JPEG, 2)
        var openedCamera: CameraDevice? = null

        reader.setOnImageAvailableListener({ r ->
            try {
                val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
                img.use {
                    val buf = it.planes[0].buffer
                    val bytes = ByteArray(buf.remaining())
                    buf.get(bytes)
                    imageBytesRef.compareAndSet(null, bytes)
                }
            } catch (t: Throwable) {
                errRef.compareAndSet(null, t)
            } finally {
                doneLatch.countDown()
            }
        }, handler)

        try {
            cm.openCamera(cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    openedCamera = camera
                    try {
                        @Suppress("DEPRECATION")
                        camera.createCaptureSession(listOf(reader.surface), object : CameraCaptureSession.StateCallback() {
                            override fun onConfigured(session: CameraCaptureSession) {
                                try {
                                    val reqBuilder = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                                        addTarget(reader.surface)
                                        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                                        set(CaptureRequest.JPEG_QUALITY, jpegQuality.toByte())
                                        if (flashAvailable && flashPref == "on") {
                                            set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON_ALWAYS_FLASH)
                                            set(CaptureRequest.FLASH_MODE, CameraMetadata.FLASH_MODE_SINGLE)
                                        } else if (flashAvailable && flashPref == "auto") {
                                            set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON_AUTO_FLASH)
                                        } else {
                                            set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                                            set(CaptureRequest.FLASH_MODE, CameraMetadata.FLASH_MODE_OFF)
                                        }
                                    }
                                    session.capture(reqBuilder.build(), null, handler)
                                } catch (t: Throwable) {
                                    errRef.compareAndSet(null, t)
                                    doneLatch.countDown()
                                }
                            }

                            override fun onConfigureFailed(session: CameraCaptureSession) {
                                errRef.compareAndSet(null, IllegalStateException("Camera capture session configure failed."))
                                doneLatch.countDown()
                            }
                        }, handler)
                    } catch (t: Throwable) {
                        errRef.compareAndSet(null, t)
                        doneLatch.countDown()
                    }
                }

                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    errRef.compareAndSet(null, IllegalStateException("Camera disconnected."))
                    doneLatch.countDown()
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    errRef.compareAndSet(null, IllegalStateException("Camera error code $error"))
                    doneLatch.countDown()
                }
            }, handler)

            val ok = doneLatch.await(20, TimeUnit.SECONDS)
            if (!ok) throw IllegalStateException("Chụp ảnh bị timeout sau 20 giây.")
            errRef.get()?.let { throw it }
            val jpegBytes = imageBytesRef.get() ?: throw IllegalStateException("Không thu được dữ liệu ảnh JPEG.")

            val baseDir = fileTools.resolveSafePath(targetDir, allowRoot = true)
            val outDir = File(baseDir, ".myai-captures").apply { mkdirs() }
            val qTag = qualityPref.replace(Regex("[^a-zA-Z0-9x]"), "").take(16).ifBlank { "med" }
            val outFile = File(outDir, "cam-${facingPref}-${qTag}-${System.currentTimeMillis()}.jpg")
            outFile.writeBytes(jpegBytes)
            AgentEventLog.log("info", "camera_capture", "Chụp ${chosenSize.width}x${chosenSize.height} (Q$jpegQuality) -> ${outFile.name} (${jpegBytes.size}B)")

            val (previewB64, previewDownscaled) = buildDownscaledPreviewBase64(jpegBytes)

            return JSONObject()
                .put("path", outFile.absolutePath)
                .put("filename", outFile.name)
                .put("size", jpegBytes.size)
                .put("width", chosenSize.width)
                .put("height", chosenSize.height)
                .put("megapixels", formatMp(chosenSize))
                .put("qualityRequested", if (reqWidth > 0 && reqHeight > 0) "${reqWidth}x${reqHeight}" else qualityPref)
                .put("jpegQuality", jpegQuality)
                .put("cameraId", cameraId)
                .put("facing", facingPref)
                .put("flash", if (flashAvailable) flashPref else "unsupported")
                .put("mimeType", "image/jpeg")
                .put("previewDownscaled", previewDownscaled)
                .put("previewBase64", previewB64)
        } finally {
            try { openedCamera?.close() } catch (_: Throwable) {}
            try { reader.close() } catch (_: Throwable) {}
            try { thread.quitSafely() } catch (_: Throwable) {}
        }
    }
}
