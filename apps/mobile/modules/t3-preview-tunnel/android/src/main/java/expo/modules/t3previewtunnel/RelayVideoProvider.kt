package expo.modules.t3previewtunnel

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.storage.StorageManager
import android.system.ErrnoException
import android.system.OsConstants
import android.util.LruCache
import java.io.FileNotFoundException
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

internal object RelayVideoReads {
  data class Block(val bytes: ByteArray, val total: Long)

  private val pending = ConcurrentHashMap<String, CompletableFuture<Block>>()
  private val cache = LruCache<Pair<String, Long>, Block>(32)

  @Volatile var send: ((String, String, Long, Int) -> Unit)? = null

  fun complete(id: String, bytes: ByteArray, total: Long) {
    pending.remove(id)?.complete(Block(bytes, total))
  }

  fun clear() {
    send = null
    pending.values.forEach { it.cancel(false) }
    cache.evictAll()
  }

  fun read(token: String, offset: Long): Block {
    val key = token to offset
    cache.get(key)?.let { return it }
    val request = send ?: throw ErrnoException("read", OsConstants.EIO)
    val id = UUID.randomUUID().toString()
    val result = CompletableFuture<Block>()
    pending[id] = result
    try {
      request(id, token, offset, BLOCK_SIZE)
      val block = result.get(30, TimeUnit.SECONDS)
      require(
        block.total > offset &&
          block.bytes.size.toLong() == minOf(BLOCK_SIZE.toLong(), block.total - offset)
      )
      cache.put(key, block)
      return block
    } catch (_: Exception) {
      throw ErrnoException("read", OsConstants.EIO)
    } finally {
      pending.remove(id)
    }
  }

  const val BLOCK_SIZE = 512 * 1024
}

class RelayVideoProvider : ContentProvider() {
  override fun onCreate() = true

  override fun getType(uri: Uri) = android.webkit.MimeTypeMap.getSingleton()
    .getMimeTypeFromExtension(uri.lastPathSegment?.substringAfterLast('.')?.lowercase())

  @Suppress("TooGenericExceptionCaught")
  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    val token = uri.pathSegments.firstOrNull() ?: throw FileNotFoundException()
    if (mode != "r" || Build.VERSION.SDK_INT < 26) throw FileNotFoundException()
    val storage = requireNotNull(context).getSystemService(StorageManager::class.java)
    val worker = HandlerThread("K3RelayVideo").apply { start() }
    try {
      return storage.openProxyFileDescriptor(
        ParcelFileDescriptor.MODE_READ_ONLY,
        object : ProxyFileDescriptorCallback() {
          private var length = -1L

          override fun onGetSize(): Long {
            if (length < 0) length = RelayVideoReads.read(token, 0).total
            return length
          }

          override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
            if (offset >= onGetSize()) return 0
            val start = offset - offset % RelayVideoReads.BLOCK_SIZE
            val block = RelayVideoReads.read(token, start)
            if (block.total != length) throw ErrnoException("read", OsConstants.EIO)
            val from = (offset - start).toInt()
            val count = minOf(size, block.bytes.size - from)
            block.bytes.copyInto(data, 0, from, from + count)
            return count
          }

          override fun onRelease() {
            worker.quitSafely()
          }
        },
        Handler(worker.looper)
      )
    } catch (error: Exception) {
      worker.quitSafely()
      throw FileNotFoundException(error.message).apply { initCause(error) }
    }
  }

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?
  ): Cursor? = null

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0

  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<out String>?
  ) = 0
}
