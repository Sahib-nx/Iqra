package com.iqra.installer

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

class IqraInstallerModule : Module() {
  private val reactContext: Context
    get() = requireNotNull(appContext.reactContext) { "React context unavailable" }

  override fun definition() = ModuleDefinition {
    Name("IqraInstaller")

    AsyncFunction("canRequestPackageInstalls") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.packageManager.canRequestPackageInstalls()
      } else {
        true
      }
    }

    AsyncFunction("openUnknownSourcesSettings") {
      val ctx = reactContext
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${ctx.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        true
      } else {
        false
      }
    }

    AsyncFunction("getInstalledSignerSha256") {
      val ctx = reactContext
      val pm = ctx.packageManager
      val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        PackageManager.GET_SIGNING_CERTIFICATES
      } else {
        @Suppress("DEPRECATION")
        PackageManager.GET_SIGNATURES
      }
      @Suppress("DEPRECATION")
      val info = pm.getPackageInfo(ctx.packageName, flags)
      extractSignerSha256(info)
    }

    AsyncFunction("sha256File") { fileUri: String ->
      val file = resolveLocalFile(fileUri)
      require(file.exists() && file.length() > 0L) { "APK file does not exist or is empty." }

      val digest = MessageDigest.getInstance("SHA-256")
      FileInputStream(file).use { input ->
        val buf = ByteArray(64 * 1024)
        var read = input.read(buf)
        while (read != -1) {
          digest.update(buf, 0, read)
          read = input.read(buf)
        }
      }
      digest.digest().joinToString("") { "%02x".format(it) }
    }

    AsyncFunction("inspectApk") { fileUri: String ->
      val file = resolveLocalFile(fileUri)
      require(file.exists() && file.length() > 0L) { "APK file does not exist or is empty." }

      val pm = reactContext.packageManager
      val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        PackageManager.GET_SIGNING_CERTIFICATES
      } else {
        @Suppress("DEPRECATION")
        PackageManager.GET_SIGNATURES
      }

      val info = pm.getPackageArchiveInfo(file.absolutePath, flags)
        ?: throw IllegalArgumentException("Invalid or corrupted APK archive.")

      val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.longVersionCode.toInt()
      } else {
        @Suppress("DEPRECATION")
        info.versionCode
      }

      val signerSha256 = extractSignerSha256(info)
      mapOf(
        "packageName" to (info.packageName ?: ""),
        "versionCode" to versionCode,
        "versionName" to (info.versionName ?: ""),
        "signerSha256" to signerSha256
      )
    }

    AsyncFunction("installApkWithSession") { fileUri: String, promise: Promise ->
      val ctx = reactContext
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.packageManager.canRequestPackageInstalls()) {
        promise.resolve(
          mapOf(
            "status" to "permission_denied",
            "message" to "Allow 'Install unknown apps' for اقرأ in Android Settings to install updates."
          )
        )
        return@AsyncFunction
      }

      val file = try {
        resolveLocalFile(fileUri)
      } catch (e: Exception) {
        promise.resolve(
          mapOf(
            "status" to "invalid",
            "message" to (e.message ?: "Invalid APK file path.")
          )
        )
        return@AsyncFunction
      }

      if (!file.exists() || file.length() == 0L) {
        promise.resolve(
          mapOf(
            "status" to "invalid",
            "message" to "Downloaded APK file is missing or empty."
          )
        )
        return@AsyncFunction
      }

      val action = "com.iqra.installer.SESSION_RESULT_${System.currentTimeMillis()}"
      var sessionId = -1
      val installer = ctx.packageManager.packageInstaller

      val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
          if (intent == null) return
          val status = intent.getIntExtra(
            PackageInstaller.EXTRA_STATUS,
            PackageInstaller.STATUS_FAILURE
          )
          val statusMsg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""

          if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION")
            val confirmIntent = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            if (confirmIntent != null) {
              confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              ctx.startActivity(confirmIntent)
              promise.resolve(
                mapOf(
                  "status" to "pending_user_action",
                  "statusCode" to status,
                  "message" to "Please confirm installation in the Android installer prompt."
                )
              )
            } else {
              promise.resolve(
                mapOf(
                  "status" to "error",
                  "statusCode" to status,
                  "message" to "Installer confirmation dialog could not be opened."
                )
              )
            }
            try { ctx.unregisterReceiver(this) } catch (_: Exception) {}
            return
          }

          try { ctx.unregisterReceiver(this) } catch (_: Exception) {}
          val mapped = mapStatus(status, statusMsg)
          promise.resolve(mapped)
        }
      }

      try {
        ContextCompat.registerReceiver(
          ctx,
          receiver,
          IntentFilter(action),
          ContextCompat.RECEIVER_NOT_EXPORTED
        )

        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setSize(file.length())
        sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)

        session.openWrite("iqra-update.apk", 0, file.length()).use { out ->
          FileInputStream(file).use { input ->
            val buf = ByteArray(64 * 1024)
            var read = input.read(buf)
            while (read != -1) {
              out.write(buf, 0, read)
              read = input.read(buf)
            }
          }
          session.fsync(out)
        }

        val callbackIntent = Intent(action).setPackage(ctx.packageName)
        val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
          PendingIntent.FLAG_UPDATE_CURRENT
        }
        val statusReceiver = PendingIntent.getBroadcast(ctx, sessionId, callbackIntent, pendingFlags)
        session.commit(statusReceiver.intentSender)
        session.close()
      } catch (e: Exception) {
        try { ctx.unregisterReceiver(receiver) } catch (_: Exception) {}
        if (sessionId != -1) {
          try { installer.abandonSession(sessionId) } catch (_: Exception) {}
        }
        promise.resolve(
          mapOf(
            "status" to "error",
            "message" to (e.message ?: "PackageInstaller session failed.")
          )
        )
      }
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

  private fun extractSignerSha256(info: android.content.pm.PackageInfo): String? {
    val bytes: ByteArray? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      info.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
    } else {
      @Suppress("DEPRECATION")
      info.signatures?.firstOrNull()?.toByteArray()
    }
    if (bytes == null) return null
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    return digest.joinToString("") { "%02x".format(it) }
  }

  private fun mapStatus(status: Int, detail: String): Map<String, Any> {
    val key = when (status) {
      PackageInstaller.STATUS_SUCCESS -> "success"
      PackageInstaller.STATUS_FAILURE_ABORTED -> "aborted"
      PackageInstaller.STATUS_FAILURE_CONFLICT -> "conflict"
      PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "incompatible"
      PackageInstaller.STATUS_FAILURE_INVALID -> "invalid"
      PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
      else -> "error"
    }
    val msg = when (key) {
      "success" -> "Update installed successfully."
      "aborted" -> "Installation was cancelled."
      "conflict" -> "Signing key or version conflicts with the installed app."
      "incompatible" -> "This APK is incompatible with this device."
      "invalid" -> "The APK archive is invalid or corrupted."
      "storage" -> "Not enough device storage to install the update."
      else -> detail.ifBlank { "Installation failed (status $status)." }
    }
    return mapOf("status" to key, "statusCode" to status, "message" to msg)
  }
}
