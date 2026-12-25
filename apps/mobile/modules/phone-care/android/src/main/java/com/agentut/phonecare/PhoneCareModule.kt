package com.agentut.phonecare

import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Process
import android.os.StatFs
import android.os.UserManager
import android.os.storage.StorageManager
import android.provider.MediaStore
import android.provider.Settings
import android.util.Size
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val DELETE_REQUEST = 7301

class PhoneCareModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private var waiting: Pair<String, Promise>? = null

  override fun definition() = ModuleDefinition {
    Name("PhoneCare")

    AsyncFunction("prints") Coroutine { ids: List<String>, kind: String -> withContext(Dispatchers.IO) { ids.map { print(it, kind) } } }

    AsyncFunction("storage") {
      val s = StatFs(Environment.getDataDirectory().path)
      mapOf("used" to (s.totalBytes - s.availableBytes).toDouble(), "total" to s.totalBytes.toDouble())
    }

    AsyncFunction("hasUsage") { hasUsage() }
    AsyncFunction("openUsageSettings") { open(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)); Unit }
    AsyncFunction("openStorage") { open(Intent(StorageManager.ACTION_MANAGE_STORAGE)) || open(Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS)) }

    /** The list of open apps shows an empty card. From Android 13 pictures of the screen still work, before it the system can only close both. */
    AsyncFunction("hideInList") {
      appContext.currentActivity?.let {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) it.setRecentsScreenshotEnabled(false)
        else it.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("apps") Coroutine { -> withContext(Dispatchers.IO) { apps() } }

    /** Only opens the system window. Android asks the person and removes the app itself. */
    AsyncFunction("uninstall") { id: String, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || waiting != null || id == context.packageName) { promise.resolve(false); return@AsyncFunction }
      waiting = id to promise
      @Suppress("DEPRECATION")
      activity.startActivityForResult(Intent(Intent.ACTION_DELETE, Uri.fromParts("package", id, null)).putExtra(Intent.EXTRA_RETURN_RESULT, true), DELETE_REQUEST)
    }

    OnActivityResult { _, result ->
      if (result.requestCode != DELETE_REQUEST) return@OnActivityResult
      val (id, promise) = waiting ?: return@OnActivityResult
      waiting = null
      promise.resolve(!installed(id)) // the answer of the window differs between makers of phones, the list of apps does not
    }
  }

  private fun open(i: Intent): Boolean = try { context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true } catch (e: Exception) { false }
  private fun installed(id: String) = try { context.packageManager.getApplicationInfo(id, 0); true } catch (e: PackageManager.NameNotFoundException) { false }

  private fun hasUsage(): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    return ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
  }

  private fun print(id: String, kind: String): Map<String, Any?> {
    val uri = if (id.startsWith("content:")) Uri.parse(id) else ContentUris.withAppendedId(if (kind == "video") MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id.toLong())
    val resolver = context.contentResolver
    return try {
      if (kind == "video") {
        val size = resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0L
        mapOf("id" to id, "size" to size.toDouble(), "digest" to null, "look" to null)
      } else {
        val (digest, size) = resolver.openInputStream(uri)?.use { Prints.digest(it) } ?: ("" to 0L)
        mapOf("id" to id, "size" to size.toDouble(), "digest" to digest.ifEmpty { null }, "look" to look(uri))
      }
    } catch (e: Exception) { mapOf("id" to id, "size" to 0.0, "digest" to null, "look" to null) }
  }

  private fun look(uri: Uri): String? = try {
    val small = context.contentResolver.loadThumbnail(uri, Size(128, 128), null)
    val soft = if (small.config == Bitmap.Config.HARDWARE) small.copy(Bitmap.Config.ARGB_8888, false) else small
    val tiny = Bitmap.createScaledBitmap(soft, Prints.WIDTH, Prints.HEIGHT, true)
    val points = IntArray(Prints.WIDTH * Prints.HEIGHT)
    tiny.getPixels(points, 0, Prints.WIDTH, 0, 0, Prints.WIDTH, Prints.HEIGHT)
    Prints.look(points)
  } catch (e: Exception) { null }

  private fun apps(): List<Map<String, Any?>> {
    val pm = context.packageManager
    val usage = hasUsage()
    val last = if (!usage) emptyMap() else {
      val now = System.currentTimeMillis()
      (context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager).queryUsageStats(UsageStatsManager.INTERVAL_YEARLY, now - 2L * 365 * 86_400_000, now)
        .groupBy { it.packageName }.mapValues { (_, v) -> v.maxOf { it.lastTimeUsed } }
    }
    val stats = context.getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager
    val policy = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    val admins = policy.activeAdmins?.map { it.packageName }?.toSet() ?: emptySet()
    val inWork = (context.getSystemService(Context.USER_SERVICE) as UserManager).isManagedProfile
    val fillers = Settings.Secure.getString(context.contentResolver, "autofill_service")?.substringBefore('/')
    val launchers = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0).map { it.activityInfo.applicationInfo }.distinctBy { it.packageName }
    return launchers.filter { it.packageName != context.packageName }.map { a ->
      val size = if (!usage) null else try { stats.queryStatsForPackage(a.storageUuid, a.packageName, Process.myUserHandle()).let { it.appBytes + it.dataBytes } } catch (e: Exception) { null }
      mapOf(
        "id" to a.packageName, "name" to pm.getApplicationLabel(a).toString(), "size" to size?.toDouble(), "lastUsed" to last[a.packageName]?.takeIf { it > 0 }?.toDouble(),
        "system" to (a.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0),
        "work" to (inWork || a.packageName in admins), "signIn" to (a.packageName == fillers),
        "category" to if (Build.VERSION.SDK_INT >= 26) ApplicationInfo.getCategoryTitle(context, a.category)?.toString() else null,
      )
    }
  }
}
