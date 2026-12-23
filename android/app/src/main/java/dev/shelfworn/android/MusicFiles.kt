package dev.shelfworn.android

import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.provider.DocumentsContract
import android.os.Environment
import android.os.storage.StorageManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.util.LinkedHashMap

/** Only persisted tree grants are addressable; paths never expose content URIs. */
class MusicFiles(private val context: Context) {
    class StorageAway : RuntimeException()
    data class Entry(val name: String, val uri: Uri, val dir: Boolean, val size: Long, val mtime: Long) {
        fun json() = JSONObject().put("name", name).put("dir", dir).put("size", size).put("mtime", mtime)
    }
    private val resolver = context.contentResolver
    private val prefs = context.getSharedPreferences("folders", Context.MODE_PRIVATE)
    private val cache = object : LinkedHashMap<String, Pair<Long, List<Entry>>>(128, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<Long, List<Entry>>>?) = size > 256
    }

    @Synchronized private fun roots(): JSONObject = JSONObject(prefs.getString("roots", "{}")!!)
    @Synchronized fun choose(uri: Uri): String {
        val roots = roots()
        for (name in roots.keys()) if (roots.getString(name) == uri.toString()) return name
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val doc = DocumentsContract.getTreeDocumentId(uri)
        val storage = doc.substringBefore(':')
        val folder = doc.substringAfter(':', "").trim('/')
        val storageName = if (storage.equals("primary", true)) "Internal storage" else
            context.getSystemService(StorageManager::class.java).storageVolumes.firstOrNull { it.uuid.equals(storage, true) }?.getDescription(context) ?: storage
        val base = "/$storageName" + if (folder.isEmpty()) "" else "/$folder"
        var name = base
        var n = 2
        while (roots.has(name)) name = "$base (${n++})"
        roots.put(name, uri.toString())
        prefs.edit().putString("roots", roots.toString()).apply()
        cache.clear()
        return name
    }
    @Synchronized fun keep(paths: Set<String>) {
        val roots = roots()
        val keys = roots.keys().asSequence().toList()
        for (key in keys) if (key !in paths) {
            val uri = Uri.parse(roots.getString(key))
            try { resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: SecurityException) { }
            roots.remove(key)
        }
        prefs.edit().putString("roots", roots.toString()).apply()
        cache.clear()
    }
    private fun root(path: String): Pair<String, Uri> {
        if (!safePath(path)) throw SecurityException("invalid path")
        val roots = roots()
        val name = roots.keys().asSequence().filter { path == it || path.startsWith("$it/") }.maxByOrNull { it.length }
            ?: throw SecurityException("outside selected folders")
        val uri = Uri.parse(roots.getString(name))
        if (storageAway(uri)) throw StorageAway()
        return name to uri
    }
    fun storageAway(path: String): Boolean = try { root(path); false } catch (_: StorageAway) { true } catch (_: Exception) { false }
    private fun storageAway(tree: Uri): Boolean {
        if (tree.authority != "com.android.externalstorage.documents") return false
        val volume = DocumentsContract.getTreeDocumentId(tree).substringBefore(':')
        if (volume.equals("primary", true)) return false
        val found = context.getSystemService(StorageManager::class.java).storageVolumes.firstOrNull { it.uuid.equals(volume, true) }
        return found == null || (found.state != Environment.MEDIA_MOUNTED && found.state != Environment.MEDIA_MOUNTED_READ_ONLY)
    }
    @Synchronized fun resolve(path: String): Entry {
        val (name, tree) = root(path)
        var entry = Entry(name.substringAfterLast('/'), DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)), true, 0, 0)
        var parent = name
        val rest = path.removePrefix(name).trim('/')
        if (rest.isEmpty()) return entry
        for (part in rest.split('/')) {
            if (!entry.dir) throw FileNotFoundException(path)
            entry = children(parent, tree, entry.uri).firstOrNull { it.name == part } ?: throw FileNotFoundException(path)
            parent += "/$part"
        }
        return entry
    }
    @Synchronized private fun children(path: String, tree: Uri, dir: Uri): List<Entry> {
        cache[path]?.let { if (android.os.SystemClock.elapsedRealtime() - it.first < 3000) return it.second }
        val projection = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED)
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(dir))
        val result = mutableListOf<Entry>()
        val cursor: Cursor = resolver.query(uri, projection, null, null, null) ?: throw FileNotFoundException(path)
        cursor.use {
            while (it.moveToNext()) {
                val name = it.getString(1) ?: continue
                if (name.isEmpty() || name.contains('/') || name == "." || name == "..") continue
                val isDir = it.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR
                result.add(Entry(name, DocumentsContract.buildDocumentUriUsingTree(tree, it.getString(0)), isDir,
                    if (isDir || it.isNull(3)) 0 else it.getLong(3), if (isDir || it.isNull(4)) 0 else it.getLong(4)))
            }
        }
        cache[path] = android.os.SystemClock.elapsedRealtime() to result
        return result
    }
    @Synchronized fun list(path: String): JSONArray {
        val entry = resolve(path)
        require(entry.dir)
        val (_, tree) = root(path)
        return JSONArray(children(path, tree, entry.uri).map { it.json() })
    }
    fun read(path: String, from: Long, length: Int): Pair<ByteArray, Long> {
        require(from >= 0 && length in 0..(8 * 1024 * 1024))
        val e = resolve(path)
        require(!e.dir)
        val data = ByteArray(minOf(length.toLong(), (e.size - from).coerceAtLeast(0)).toInt())
        resolver.openFileDescriptor(e.uri, "r")?.use { descriptor ->
            FileInputStream(descriptor.fileDescriptor).use { stream ->
                stream.channel.position(from)
                var done = 0
                while (done < data.size) { val n = stream.read(data, done, data.size - done); if (n < 0) break; done += n }
                return data.copyOf(done) to e.size
            }
        } ?: throw FileNotFoundException(path)
    }
}

internal fun safePath(path: String): Boolean = path.startsWith('/') && path.split('/').none { it == ".." || it == "." || it.indexOf('\u0000') >= 0 }
