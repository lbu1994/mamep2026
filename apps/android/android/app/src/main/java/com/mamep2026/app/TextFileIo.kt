package com.mamep2026.app

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction

/** UTF-8 limits shared with file-bridge-contract.ts. No Android or workspace dependencies. */
internal object TextFileIo {
    const val BRIDGE_VERSION = 0
    const val MAX_BYTES = 16 * 1024 * 1024
    const val MAX_NAME_LENGTH = 255
    private const val READ_CHUNK_BYTES = 8192
    val MIME_TYPES = setOf("application/json", "text/csv", "text/plain", "application/octet-stream", "application/zip", "application/wasm")

    class TooLargeException : Exception("Text file exceeds the byte limit")

    // DocumentsUI 会为 text/plain 自动补 .txt，导致 Trace 无法按文件扩展名识别历史和视图。
    fun documentType(name: String, mimeType: String): String {
        if (mimeType != "text/plain") return mimeType
        return when (name.substringAfterLast('.', "").lowercase()) {
            "mtrace" -> "application/vnd.mamep.mtrace"
            "mview" -> "application/vnd.mamep.mview"
            else -> mimeType
        }
    }

    fun validName(name: String): Boolean =
        name.isNotBlank() && name.length <= MAX_NAME_LENGTH && name != "." && name != ".." &&
            name.none { it == '/' || it == '\\' || it.code < 32 || it.code == 127 }

    /** Read at most MAX_BYTES plus one byte before rejecting an oversized stream. */
    fun read(input: InputStream): String {
        val output = ByteArrayOutputStream()
        val chunk = ByteArray(READ_CHUNK_BYTES)
        while (true) {
            if (Thread.currentThread().isInterrupted) throw InterruptedException()
            val count = input.read(chunk, 0, minOf(chunk.size, MAX_BYTES - output.size() + 1))
            if (count < 0) break
            if (count == 0) throw IOException("Document stream made no progress")
            if (count > MAX_BYTES - output.size()) throw TooLargeException()
            output.write(chunk, 0, count)
        }
        return Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(output.toByteArray())).toString()
    }

    /** Reject invalid UTF-16 or oversized UTF-8 before opening a save picker. */
    fun encode(content: String): ByteArray {
        if (content.length > MAX_BYTES) throw TooLargeException()
        val encoded = Charsets.UTF_8.newEncoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .encode(CharBuffer.wrap(content))
        if (encoded.remaining() > MAX_BYTES) throw TooLargeException()
        return ByteArray(encoded.remaining()).also { encoded.get(it) }
    }
}
