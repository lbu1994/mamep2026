package com.mamep2026.app

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.nio.charset.CharacterCodingException

class TextFileIoTest {
    @Test
    fun preservesTraceExtensionsWithoutChangingOtherSaveTypes() {
        assertEquals("application/vnd.mamep.mtrace", TextFileIo.documentType("sample.mtrace", "text/plain"))
        assertEquals("application/vnd.mamep.mview", TextFileIo.documentType("sample.MVIEW", "text/plain"))
        assertEquals("text/plain", TextFileIo.documentType("sample.mtrace.txt", "text/plain"))
        assertEquals("text/csv", TextFileIo.documentType("sample.csv", "text/csv"))
        assertEquals("application/json", TextFileIo.documentType("sample.mtrace", "application/json"))
    }

    @Test
    fun preservesUtf8BomNewlinesAndEmptyText() {
        val expectedBytes = byteArrayOf(0xef.toByte(), 0xbb.toByte(), 0xbf.toByte(),
            0xe4.toByte(), 0xb8.toByte(), 0xad.toByte(), 0x2c, 0x31, 0x0d, 0x0a)
        val content = "\uFEFF中,1\r\n"
        assertArrayEquals(expectedBytes, TextFileIo.encode(content))
        assertEquals(content, TextFileIo.read(ByteArrayInputStream(expectedBytes)))
        assertEquals("", TextFileIo.read(ByteArrayInputStream(byteArrayOf())))
        assertArrayEquals(byteArrayOf(), TextFileIo.encode(""))
    }

    @Test
    fun rejectsMalformedUtf8AndUnpairedSurrogates() {
        assertThrows(CharacterCodingException::class.java) {
            TextFileIo.read(ByteArrayInputStream(byteArrayOf(0xc3.toByte(), 0x28)))
        }
        assertThrows(CharacterCodingException::class.java) { TextFileIo.encode("\uD800") }
    }

    @Test
    fun acceptsExactByteLimitAndRejectsOversizedUtf8() {
        val exact = "a".repeat(TextFileIo.MAX_BYTES)
        assertEquals(TextFileIo.MAX_BYTES, TextFileIo.encode(exact).size)
        assertEquals(exact, TextFileIo.read(ByteArrayInputStream(exact.toByteArray())))
        assertThrows(TextFileIo.TooLargeException::class.java) {
            TextFileIo.encode("é".repeat(TextFileIo.MAX_BYTES / 2 + 1))
        }
    }

    @Test
    fun stopsOversizedUnknownLengthStreamsAfterOneExtraByte() {
        var consumed = 0
        val input = object : InputStream() {
            override fun read(): Int { consumed++; return 65 }
            override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                buffer.fill(65.toByte(), offset, offset + length)
                consumed += length
                return length
            }
        }
        assertThrows(TextFileIo.TooLargeException::class.java) { TextFileIo.read(input) }
        assertEquals(TextFileIo.MAX_BYTES + 1, consumed)
    }

    @Test
    fun propagatesReadFailuresInsteadOfReturningPartialText() {
        val input = object : InputStream() {
            var reads = 0
            override fun read(): Int {
                if (reads++ > 0) throw IOException("Provider read failed")
                return 65
            }
        }
        assertThrows(IOException::class.java) { TextFileIo.read(input) }
    }

    @Test
    fun rejectsStreamsThatMakeNoProgress() {
        val input = object : InputStream() {
            override fun read(): Int = 0
            override fun read(buffer: ByteArray, offset: Int, length: Int): Int = 0
        }
        assertThrows(IOException::class.java) { TextFileIo.read(input) }
    }

    @Test
    fun rejectsPathsAndAcceptsUnicodeNames() {
        for (name in listOf("", " ", ".", "..", "../a.json", "C:\\a.json", "a\u0000", "x".repeat(256))) {
            assertFalse(TextFileIo.validName(name))
        }
        assertTrue(TextFileIo.validName("工作区.json"))
        assertTrue(TextFileIo.validName("x".repeat(255)))
    }
}
