package ru.ligalive.android

import android.Manifest
import android.app.*
import android.app.job.*
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.PersistableBundle
import dagger.hilt.android.AndroidEntryPoint
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.*
import ru.ligalive.android.data.LibraryRepository
import ru.ligalive.android.domain.model.SavedTournament

private const val JOB = 2201
private const val CHANNEL = "tournament-live"
internal const val ALERT_EVENT = "liveEvent"
internal const val ALERT_OWNER = "liveOwner"

@Singleton
class LiveAlerts @Inject constructor(@ApplicationContext private val context: Context) {
  private val jobs = requireNotNull(context.getSystemService(JobScheduler::class.java))
  private val manager = requireNotNull(context.getSystemService(NotificationManager::class.java))

  fun allowed(): Boolean = manager.areNotificationsEnabled() &&
    manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

  fun scheduled(viewer: String) = jobs.getPendingJob(JOB)?.extras?.getString(ALERT_OWNER) == viewer

  fun enable(viewer: String) {
    manager.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.live_alerts),
      NotificationManager.IMPORTANCE_DEFAULT))
    if (scheduled(viewer)) return
    cancel()
    val job = JobInfo.Builder(JOB, ComponentName(context, LiveAlertJob::class.java))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setPeriodic(15 * 60_000L)
      .setPersisted(true)
      .setExtras(PersistableBundle().apply { putString(ALERT_OWNER, viewer) })
      .build()
    check(jobs.schedule(job) == JobScheduler.RESULT_SUCCESS)
  }

  fun connect(viewer: String) {
    enable(viewer)
    context.startForegroundService(Intent(context, LiveSignalService::class.java).putExtra(ALERT_OWNER, viewer))
  }

  fun disconnect() {
    val intent = Intent(context, LiveSignalService::class.java)
    context.stopService(intent)
  }

  fun cancel() {
    disconnect()
    jobs.cancel(JOB)
    manager.cancelAll()
  }

  fun dismiss(id: String) = manager.cancel(id, JOB)

  fun notify(viewer: String, item: SavedTournament) {
    if (!scheduled(viewer) || !allowed()) return
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val intent = Intent(context, MainActivity::class.java).apply {
      action = "ru.ligalive.android.LIVE.${item.id}"
      putExtra(ALERT_EVENT, item.id)
      putExtra(ALERT_OWNER, viewer)
      flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val open = PendingIntent.getActivity(context, 0, intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    manager.notify(item.id, JOB, Notification.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.ic_live_alert)
      .setContentTitle(context.getString(R.string.alert_started))
      .setContentText(item.title).setStyle(Notification.BigTextStyle().bigText(item.title))
      .setContentIntent(open).setAutoCancel(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .build())
  }
}

@AndroidEntryPoint
class LiveAlertJob : JobService() {
  @Inject lateinit var library: LibraryRepository
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var running: Job? = null

  override fun onStartJob(params: JobParameters): Boolean {
    val viewer = params.extras.getString(ALERT_OWNER) ?: return false
    running = scope.launch {
      try {
        library.refresh(viewer, background = true)
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        // Следующая плановая проверка продолжит с последнего полного снимка.
      }
      jobFinished(params, false)
    }
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    running?.cancel()
    return false
  }

  override fun onDestroy() {
    scope.cancel()
    super.onDestroy()
  }
}
