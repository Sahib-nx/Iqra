package com.iqra.installer

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Disk-backed native PDF page renderer using Android's built-in `PdfRenderer`.
 * Streams one page at a time via ParcelFileDescriptor so large PDFs (e.g., 570 MB - 1 GB)
 * open offline with minimal RAM and zero extra APK native dependencies.
 */
class IqraPdfRendererModule : Module() {
  private val reactContext: Context
    get() = requireNotNull(appContext.reactContext) { "React context unavailable" }

  private val lock = Any()
  private var activeSessionId: String? = null
  private var activeDescriptor: ParcelFileDescriptor? = null
  private var activeRenderer: PdfRenderer? = null

  override fun definition() = ModuleDefinition {
    Name("IqraPdfRenderer")

    AsyncFunction("openPdf") { fileUri: String ->
      synchronized(lock) {
        val file = resolveLocalFile(fileUri)
        if (!file.exists() || file.length() <= 0L) {
          throw IllegalArgumentException("PDF file does not exist or is empty.")
        }

        closeLocked()

        val descriptor = try {
          ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        } catch (e: IOException) {
          throw IllegalStateException("Could not open PDF file from storage: ${e.message}")
        }

        val renderer = try {
          PdfRenderer(descriptor)
        } catch (e: SecurityException) {
          try { descriptor.close() } catch (_: Exception) {}
          throw IllegalStateException("This PDF is password-protected or encrypted and cannot be opened.")
        } catch (e: Exception) {
          try { descriptor.close() } catch (_: Exception) {}
          throw IllegalStateException("Could not initialize native PDF renderer: ${e.message}")
        }

        val sessionId = UUID.randomUUID().toString()
        activeSessionId = sessionId
        activeDescriptor = descriptor
        activeRenderer = renderer

        mapOf(
          "sessionId" to sessionId,
          "pageCount" to renderer.pageCount
        )
      }
    }

    AsyncFunction("renderPage") { sessionId: String, pageIndex: Int, targetWidthPx: Int ->
      synchronized(lock) {
        val renderer = requireActiveRenderer(sessionId)
        val count = renderer.pageCount
        if (pageIndex < 0 || pageIndex >= count) {
          throw IndexOutOfBoundsException("Page index $pageIndex out of range (0..${count - 1}).")
        }

        val widthClamp = max(320, min(2200, targetWidthPx))
        val cacheDir = getPagesCacheDir()
        trimCacheFiles(cacheDir, maxFiles = 6)

        val outFile = File(cacheDir, "${sessionId}_p${pageIndex}_w${widthClamp}.jpg")
        val dimensions = renderPageToBitmap(renderer, pageIndex, widthClamp) { bitmap ->
          FileOutputStream(outFile).use { out ->
            bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
          }
        }

        mapOf(
          "imageUri" to Uri.fromFile(outFile).toString(),
          "width" to dimensions.first,
          "height" to dimensions.second,
          "pageIndex" to pageIndex,
          "pageCount" to count
        )
      }
    }

    AsyncFunction("renderPageBase64") { sessionId: String, pageIndex: Int, targetWidthPx: Int ->
      synchronized(lock) {
        val renderer = requireActiveRenderer(sessionId)
        val count = renderer.pageCount
        if (pageIndex < 0 || pageIndex >= count) {
          throw IndexOutOfBoundsException("Page index $pageIndex out of range (0..${count - 1}).")
        }

        val widthClamp = max(640, min(1800, targetWidthPx))
        val bytes = ByteArrayOutputStream()
        renderPageToBitmap(renderer, pageIndex, widthClamp) { bitmap ->
          bitmap.compress(Bitmap.CompressFormat.JPEG, 82, bytes)
        }
        Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
      }
    }

    AsyncFunction("closePdf") { sessionId: String? ->
      synchronized(lock) {
        if (sessionId == null || sessionId == activeSessionId) {
          closeLocked()
          true
        } else {
          false
        }
      }
    }

    OnDestroy {
      synchronized(lock) {
        closeLocked()
      }
    }
  }

  private fun requireActiveRenderer(sessionId: String): PdfRenderer {
    val current = activeRenderer
    if (current == null || activeSessionId != sessionId) {
      throw IllegalStateException("PDF session is closed or expired. Reopen the book.")
    }
    return current
  }

  private fun renderPageToBitmap(
    renderer: PdfRenderer,
    pageIndex: Int,
    targetWidthPx: Int,
    consume: (Bitmap) -> Unit
  ): Pair<Int, Int> {
    val page = renderer.openPage(pageIndex)
    var bitmap: Bitmap? = null
    try {
      val srcW = max(1, page.width)
      val srcH = max(1, page.height)
      val scale = targetWidthPx.toDouble() / srcW.toDouble()
      var outW = max(1, (srcW * scale).roundToInt())
      var outH = max(1, (srcH * scale).roundToInt())
      // Guard against extreme aspect ratios causing OOM allocations
      val maxHeight = 3600
      if (outH > maxHeight) {
        val hScale = maxHeight.toDouble() / outH.toDouble()
        outH = maxHeight
        outW = max(1, (outW * hScale).roundToInt())
      }

      val created = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
      bitmap = created
      val canvas = Canvas(created)
      canvas.drawColor(Color.WHITE)
      page.render(created, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
      consume(created)
      return Pair(outW, outH)
    } finally {
      bitmap?.recycle()
      page.close()
    }
  }

  private fun resolveLocalFile(fileUri: String): File {
    val clean = if (fileUri.startsWith("file://")) {
      requireNotNull(Uri.parse(fileUri).path) { "Malformed file URI." }
    } else {
      fileUri
    }
    return File(clean)
  }

  private fun getPagesCacheDir(): File {
    val dir = File(reactContext.cacheDir, "iqra-pdf-pages")
    if (!dir.exists()) {
      dir.mkdirs()
    }
    return dir
  }

  private fun trimCacheFiles(dir: File, maxFiles: Int) {
    val files = dir.listFiles()?.sortedBy { it.lastModified() } ?: return
    if (files.size <= maxFiles) return
    for (f in files.take(files.size - maxFiles)) {
      try { f.delete() } catch (_: Exception) {}
    }
  }

  private fun closeLocked() {
    try { activeRenderer?.close() } catch (_: Exception) {}
    try { activeDescriptor?.close() } catch (_: Exception) {}
    activeRenderer = null
    activeDescriptor = null
    activeSessionId = null
    try {
      val dir = File(reactContext.cacheDir, "iqra-pdf-pages")
      if (dir.exists()) {
        dir.listFiles()?.forEach { f -> try { f.delete() } catch (_: Exception) {} }
      }
    } catch (_: Exception) {}
  }
}
