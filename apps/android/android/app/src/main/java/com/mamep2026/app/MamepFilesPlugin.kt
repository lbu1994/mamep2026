package com.mamep2026.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.CancellationSignal
import android.os.OperationCanceledException
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.Closeable
import java.io.IOException
import java.nio.charset.CharacterCodingException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** User-selected text files only. No path, directory or persistent URI permission API. */
@CapacitorPlugin(name = "MamepFiles")
class MamepFilesPlugin : Plugin() {
    private class Pending(val call: PluginCall, val bytes: ByteArray?) {
        val signal = CancellationSignal()
        var stream: Closeable? = null
        var started = false
    }

    private val lock = Any()
    private val executor = ThreadPoolExecutor(
        1, 1, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue<Runnable>(1),
    )
    private var pending: Pending? = null
    private var destroyed = false

    @PluginMethod
    fun openTextFile(call: PluginCall) {
        if (!validRequest(call, setOf("version", "suggestedName"))) return
        if (call.data.has("suggestedName")) {
            val name = call.getString("suggestedName")
            if (name == null || !TextFileIo.validName(name)) {
                call.reject("Invalid suggested file name", "FILE_REQUEST_INVALID")
                return
            }
        }
        val job = begin(call, null) ?: return
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            // Providers can label JSON as binary. Content is validated after selection.
            type = "*/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        launch(job, intent)
    }

    @PluginMethod
    fun saveTextFile(call: PluginCall) {
        if (!validRequest(call, setOf("version", "suggestedName", "content", "mimeType", "encoding"))) return
        val name = call.getString("suggestedName")
        val content = call.getString("content")
        val mimeType = call.getString("mimeType")
        if (name == null || !TextFileIo.validName(name) || content == null ||
            mimeType == null || mimeType !in TextFileIo.MIME_TYPES) {
            call.reject("Invalid text file request", "FILE_REQUEST_INVALID")
            return
        }
        val bytes = try {
            when (call.getString("encoding") ?: "utf8") {
                "utf8" -> {
                    require(mimeType in setOf("application/json", "text/csv", "text/plain")) { "Invalid text MIME type" }
                    TextFileIo.encode(content)
                }
                "base64" -> {
                    require(content.length <= 16 * 1024 * 1024) { "File exceeds the size limit" }
                    val decoded = android.util.Base64.decode(content, android.util.Base64.NO_WRAP)
                    require(android.util.Base64.encodeToString(decoded, android.util.Base64.NO_WRAP) == content) { "Invalid Base64 data" }
                    decoded
                }
                else -> throw IllegalArgumentException("Unsupported file encoding")
            }
        } catch (error: Exception) {
            reject(call, error)
            return
        }
        val job = begin(call, bytes) ?: return
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = TextFileIo.documentType(name, mimeType)
            putExtra(Intent.EXTRA_TITLE, name)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        launch(job, intent)
    }

    private fun validRequest(call: PluginCall, allowed: Set<String>): Boolean {
        if (call.data.opt("version") != TextFileIo.BRIDGE_VERSION ||
            call.data.keys().asSequence().any { it !in allowed }) {
            call.reject("Invalid file bridge version or fields", "FILE_REQUEST_INVALID")
            return false
        }
        return true
    }

    private fun begin(call: PluginCall, bytes: ByteArray?): Pending? = synchronized(lock) {
        when {
            destroyed -> {
                call.reject("File host is closed", "FILE_HOST_CLOSED")
                null
            }
            pending != null -> {
                call.reject("Another file operation is active", "FILE_BUSY")
                null
            }
            else -> Pending(call, bytes).also { pending = it }
        }
    }

    private fun launch(job: Pending, intent: Intent) {
        activity.runOnUiThread {
            synchronized(lock) {
                if (destroyed || pending !== job) return@runOnUiThread
                try {
                    startActivityForResult(job.call, intent, "fileSelected")
                } catch (error: Exception) {
                    finish(job, error = error)
                }
            }
        }
    }

    @ActivityCallback
    private fun fileSelected(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val job = synchronized(lock) {
            val active = pending
            if (destroyed || active == null || active.call !== call) {
                // A restored activity must not replay a save from a previous WebView.
                call.reject("File host is closed", "FILE_HOST_CLOSED")
                call.release(bridge)
                return
            }
            if (active.started) return
            active.started = true
            active
        }
        if (result.resultCode == Activity.RESULT_CANCELED) {
            finish(job, response = response(job, null, false))
            return
        }
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null || uri.scheme != "content") {
            finish(job, error = IOException("No document URI returned"))
            return
        }
        try {
            executor.execute { transfer(job, uri) }
        } catch (error: Exception) {
            finish(job, error = error)
        }
    }

    private fun transfer(job: Pending, uri: Uri) {
        try {
            job.signal.throwIfCanceled()
            val resolver = context.contentResolver
            val bytes = job.bytes
            val content = if (bytes == null) {
                val descriptor = resolver.openAssetFileDescriptor(uri, "r", job.signal)
                    ?: throw IOException("Unable to open document")
                descriptor.use { asset ->
                    asset.createInputStream().use { input ->
                        attachStream(job, input)
                        TextFileIo.read(input)
                    }
                }
            } else {
                val descriptor = resolver.openAssetFileDescriptor(uri, "wt", job.signal)
                    ?: throw IOException("Unable to create document")
                descriptor.use { asset ->
                    asset.createOutputStream().use { output ->
                        attachStream(job, output)
                        output.write(bytes)
                        output.flush()
                    }
                }
                null
            }
            // Resolve only after flush and both stream/descriptor closes succeed.
            finish(job, response = response(job, content, bytes != null))
        } catch (error: Exception) {
            finish(job, error = error)
        }
    }

    private fun attachStream(job: Pending, stream: Closeable) = synchronized(lock) {
        if (destroyed || pending !== job) throw OperationCanceledException()
        job.stream = stream
    }

    private fun response(job: Pending, content: String?, saved: Boolean): JSObject = JSObject().apply {
        put("version", TextFileIo.BRIDGE_VERSION)
        if (job.bytes == null) {
            put("content", content ?: JSONObject.NULL)
        } else {
            put("saved", saved)
            put("filePath", JSONObject.NULL)
        }
    }

    private fun finish(job: Pending, response: JSObject? = null, error: Exception? = null) {
        synchronized(lock) {
            if (pending !== job) return
            pending = null
            job.stream = null
            if (error != null) reject(job.call, error)
            else if (response != null) job.call.resolve(response)
            else job.call.reject("File operation failed", "FILE_IO_FAILED")
            job.call.release(bridge)
        }
    }

    private fun reject(call: PluginCall, error: Exception) {
        val code = when (error) {
            is SecurityException -> "FILE_PERMISSION_DENIED"
            is ActivityNotFoundException -> "FILE_PICKER_UNAVAILABLE"
            is TextFileIo.TooLargeException -> "FILE_TOO_LARGE"
            is CharacterCodingException -> "FILE_ENCODING_INVALID"
            is OperationCanceledException, is InterruptedException -> "FILE_HOST_CLOSED"
            else -> "FILE_IO_FAILED"
        }
        // Provider exception text can expose document URIs; return only a stable code.
        call.reject("Text file operation failed", code)
    }

    override fun handleOnDestroy() {
        val job = synchronized(lock) {
            destroyed = true
            pending.also { pending = null }
        }
        try {
            if (job != null) {
                job.call.reject("File host is closed", "FILE_HOST_CLOSED")
                job.call.release(bridge)
                try {
                    job.signal.cancel()
                } finally {
                    try {
                        job.stream?.close()
                    } catch (_: IOException) {
                        // The caller already received FILE_HOST_CLOSED; no retry or late success.
                    }
                }
            }
        } finally {
            executor.shutdownNow()
            super.handleOnDestroy()
        }
    }
}
