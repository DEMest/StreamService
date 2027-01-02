package ru.ligalive.android

import android.app.*
import android.content.Intent
import android.os.IBinder
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject
import kotlinx.coroutines.*
import ru.ligalive.android.data.LibraryRepository
import ru.ligalive.android.data.LiveSignals

internal const val SIGNAL_ID = 2202
private const val SIGNAL_CHANNEL = "live-connection"

@AndroidEntryPoint
class LiveSignalService : Service() {
  @Inject lateinit var library: LibraryRepository
  @Inject lateinit var alerts: LiveAlerts
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val signals = LiveSignals()
  private var running: Job? = null
  private var owner: String? = null
  @Volatile private var lastStart = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    val channel = NotificationChannel(SIGNAL_CHANNEL, getString(R.string.instant_alerts),
      NotificationManager.IMPORTANCE_LOW)
    requireNotNull(getSystemService(NotificationManager::class.java)).createNotificationChannel(channel)
    startForeground(SIGNAL_ID, status(R.string.push_connecting))
  }

  private fun status(text: Int): Notification {
    val open = PendingIntent.getActivity(this, SIGNAL_ID, Intent(this, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
    return Notification.Builder(this, SIGNAL_CHANNEL)
      .setSmallIcon(R.drawable.ic_live_alert).setOngoing(true).setOnlyAlertOnce(true)
      .setContentTitle(getString(R.string.instant_alerts)).setContentText(getString(text))
      .setContentIntent(open).build()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStart = startId
    val viewer = intent?.getStringExtra(ALERT_OWNER)
    if (viewer == null || !alerts.scheduled(viewer) || !alerts.allowed()) {
      stopSelf(startId)
      return START_NOT_STICKY
    }
    if (owner == viewer && running?.isActive == true) return START_NOT_STICKY
    running?.cancel()
    owner = viewer
    running = scope.launch {
      var wait = 1000L
      while (isActive && alerts.scheduled(viewer) && alerts.allowed()) {
        try {
          var connected = false
          signals.snapshots().collect { live ->
            if (!connected) {
              startForeground(SIGNAL_ID, status(R.string.push_ready))
              connected = true
            }
            if (!library.receive(viewer, live)) {
              ensureActive()
              stopSelf(lastStart)
              throw CancellationException()
            }
            wait = 1000L
          }
        } catch (e: CancellationException) {
          throw e
        } catch (_: Exception) {
          ensureActive()
          startForeground(SIGNAL_ID, status(R.string.push_connecting))
        }
        delay(wait)
        wait = (wait * 2).coerceAtMost(60000L)
      }
      ensureActive()
      stopSelf(lastStart)
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    scope.cancel()
    super.onDestroy()
  }
}
