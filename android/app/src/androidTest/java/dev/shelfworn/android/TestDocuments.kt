package dev.shelfworn.android

import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsProvider
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** A tiny documents-shaped provider with deterministic content, without access to personal files. */
class TestDocuments : DocumentsProvider() {
    override fun onCreate() = true
    override fun queryRoots(projection: Array<out String>?): Cursor {
        val names = projection ?: arrayOf(DocumentsContract.Root.COLUMN_ROOT_ID, DocumentsContract.Root.COLUMN_DOCUMENT_ID,
            DocumentsContract.Root.COLUMN_TITLE, DocumentsContract.Root.COLUMN_FLAGS, DocumentsContract.Root.COLUMN_MIME_TYPES)
        val values: Map<String, Any> = mapOf(DocumentsContract.Root.COLUMN_ROOT_ID to "test", DocumentsContract.Root.COLUMN_DOCUMENT_ID to "test:root",
            DocumentsContract.Root.COLUMN_TITLE to "Shelfworn test", DocumentsContract.Root.COLUMN_FLAGS to DocumentsContract.Root.FLAG_SUPPORTS_IS_CHILD,
            DocumentsContract.Root.COLUMN_MIME_TYPES to "audio/*")
        return MatrixCursor(names).apply { addRow(names.map { values[it] }.toTypedArray()) }
    }
    private fun document(id: String, projection: Array<out String>?): Cursor {
        val names = projection ?: arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED, DocumentsContract.Document.COLUMN_FLAGS)
        val root = id == "test:root"
        val values: Map<String, Any> = mapOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID to id,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME to if (root) "Test Music" else "track.wav",
            DocumentsContract.Document.COLUMN_MIME_TYPE to if (root) DocumentsContract.Document.MIME_TYPE_DIR else "audio/wav",
            DocumentsContract.Document.COLUMN_SIZE to if (root) 0L else wav().size.toLong(),
            DocumentsContract.Document.COLUMN_LAST_MODIFIED to 1234L, DocumentsContract.Document.COLUMN_FLAGS to 0)
        return MatrixCursor(names).apply { addRow(names.map { values[it] }.toTypedArray()) }
    }
    override fun queryDocument(documentId: String, projection: Array<out String>?) = document(documentId, projection)
    override fun queryChildDocuments(parentDocumentId: String, projection: Array<out String>?, sortOrder: String?): Cursor = document("test:track.wav", projection)
    override fun isChildDocument(parentDocumentId: String, documentId: String) = parentDocumentId == "test:root" && documentId == "test:track.wav"
    override fun openDocument(documentId: String, mode: String, signal: android.os.CancellationSignal?): ParcelFileDescriptor {
        require(mode == "r")
        val file = File(context!!.cacheDir, "test-tone.wav")
        file.writeBytes(wav())
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    companion object {
        fun wav(): ByteArray {
            val rate = 8000
            val size = rate * 30 * 2
            val b = ByteBuffer.allocate(44 + size).order(ByteOrder.LITTLE_ENDIAN)
            b.put("RIFF".toByteArray()).putInt(36 + size).put("WAVEfmt ".toByteArray()).putInt(16)
                .putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
                .put("data".toByteArray()).putInt(size)
            repeat(rate * 30) { b.putShort((kotlin.math.sin(it * 2.0 * Math.PI * 440 / rate) * 2000).toInt().toShort()) }
            return b.array()
        }
    }
}
