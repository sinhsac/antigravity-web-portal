package info.hotrogiaiphapso.myai.extended

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.Size
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class CameraTool(private val context: Context, private val fileTools: FileWorkspaceTools) {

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
            arr.put(JSONObject().put("id", id).put("facing", facing))
        }
        return JSONObject().put("cameras", arr).put("count", arr.length())
    }

    @SuppressLint("MissingPermission")
    fun capturePhoto(facingPref: String = "back", targetDir: String? = null): JSONObject {
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            throw SecurityException("Chưa cấp quyền Camera cho MyAI Extended. Hãy mở ứng dụng trên Android và bấm 'Cấp quyền Camera'.")
        }
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: throw IllegalStateException("CameraManager không khả dụng.")

        val desiredFacing = if (facingPref.equals("front", ignoreCase = true)) {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }

        val cameraId = cm.cameraIdList.firstOrNull { id ->
            cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == desiredFacing
        } ?: cm.cameraIdList.firstOrNull()
            ?: throw IllegalStateException("Không tìm thấy camera nào trên thiết bị.")

        val chars = cm.getCameraCharacteristics(cameraId)
        val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
        val sizes = map?.getOutputSizes(ImageFormat.JPEG)?.toList().orEmpty()
        // Pick a crisp, fast resolution (~1280px wide) to keep upload & vision super fast
        val chosenSize: Size = sizes
            .filter { it.width <= 1600 && it.height <= 1600 }
            .maxByOrNull { it.width * it.height }
            ?: sizes.minByOrNull { it.width * it.height }
            ?: Size(1280, 720)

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
                                    val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                                        addTarget(reader.surface)
                                        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                                        set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                                    }.build()
                                    session.capture(req, null, handler)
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

            val ok = doneLatch.await(15, TimeUnit.SECONDS)
            if (!ok) throw IllegalStateException("Chụp ảnh bị timeout sau 15 giây.")
            errRef.get()?.let { throw it }
            val jpegBytes = imageBytesRef.get() ?: throw IllegalStateException("Không thu được dữ liệu ảnh JPEG.")

            val baseDir = if (!targetDir.isNullOrBlank()) File(targetDir) else fileTools.workspaceRoot()
            val outDir = File(baseDir, ".myai-captures").apply { mkdirs() }
            val outFile = File(outDir, "cam-${facingPref}-${System.currentTimeMillis()}.jpg")
            outFile.writeBytes(jpegBytes)
            AgentEventLog.log("info", "camera_capture", "Chụp ảnh ${outFile.name} (${jpegBytes.size} bytes)")

            return JSONObject()
                .put("path", outFile.absolutePath)
                .put("filename", outFile.name)
                .put("size", jpegBytes.size)
                .put("width", chosenSize.width)
                .put("height", chosenSize.height)
                .put("facing", facingPref)
                .put("mimeType", "image/jpeg")
                .put("previewBase64", if (jpegBytes.size <= 2 * 1024 * 1024) Base64.encodeToString(jpegBytes, Base64.NO_WRAP) else "")
        } finally {
            try { openedCamera?.close() } catch (_: Throwable) {}
            try { reader.close() } catch (_: Throwable) {}
            try { thread.quitSafely() } catch (_: Throwable) {}
        }
    }
}
