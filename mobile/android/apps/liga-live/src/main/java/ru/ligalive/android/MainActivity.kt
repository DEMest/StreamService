package ru.ligalive.android

import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.util.Rational
import android.widget.Toast
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.*
import dagger.hilt.android.AndroidEntryPoint
import ru.ligalive.android.ui.AuthViewModel
import ru.ligalive.android.ui.LigaRoot

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
  private val model by viewModels<AuthViewModel>()
  internal var pip by mutableStateOf(false)
    private set

  internal val supportsPip by lazy {
    packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
  }
  private var autoPip = false

  private fun pipParams() = PictureInPictureParams.Builder().apply {
    setAspectRatio(Rational(16, 9))
    if (Build.VERSION.SDK_INT >= 31) setAutoEnterEnabled(autoPip)
  }.build()

  internal fun allowAutoPip(enabled: Boolean) {
    if (!supportsPip || enabled == autoPip) return
    autoPip = enabled
    if (Build.VERSION.SDK_INT >= 31) setPictureInPictureParams(pipParams())
  }

  internal fun enterPip(manual: Boolean = true) {
    if (!supportsPip || isInPictureInPictureMode || isFinishing) return
    val entered = try {
      enterPictureInPictureMode(pipParams())
    } catch (_: IllegalStateException) {
      false
    }
    if (!entered && manual) Toast.makeText(this, R.string.pip_disabled, Toast.LENGTH_LONG).show()
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (Build.VERSION.SDK_INT < 31 && autoPip) enterPip(false)
  }

  internal var liveAlert by mutableStateOf<Pair<String, String>?>(null)
    private set

  internal var link by mutableStateOf<SiteLink?>(null)
    private set

  internal fun consumeLink() {
    link = null
    intent.data = null
  }

  private fun readAlert(intent: Intent) {
    link = null
    liveAlert = null
    if (intent.action == Intent.ACTION_VIEW) {
      val value = intent.dataString ?: return
      link = siteLink(value)
      // Не перехватываем закрытые ссылки, архивы каналов и разделы сайта без экрана в приложении.
      if (link == null && siteUri(value)?.rawPath?.let { it.startsWith("/watch/") || it.startsWith("/events/") } == true) {
        openInBrowser(requireNotNull(intent.data))
        intent.data = null
      }
      return
    }
    val event = intent.getStringExtra(ALERT_EVENT) ?: return
    val owner = intent.getStringExtra(ALERT_OWNER) ?: return
    if (event.matches(Regex("[A-Za-z0-9_-]{1,128}"))) liveAlert = owner to event
  }

  private fun openInBrowser(uri: android.net.Uri) {
    // Выбор приложения проходит без передачи ссылки с ключом предпросмотра.
    val probe = Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://example.invalid/"))
      .addCategory(Intent.CATEGORY_BROWSABLE)
    val browsers = packageManager.queryIntentActivities(probe,
      PackageManager.MATCH_DEFAULT_ONLY or PackageManager.GET_RESOLVED_FILTER)
      .filter { it.activityInfo.exported && it.activityInfo.packageName != packageName &&
        it.filter?.countDataAuthorities() == 0 }
      .associateBy { it.activityInfo.packageName }
    val preferred = packageManager.resolveActivity(probe, PackageManager.MATCH_DEFAULT_ONLY)
      ?.activityInfo?.packageName
    fun failed() = Toast.makeText(this, R.string.link_failed, Toast.LENGTH_SHORT).show()
    fun launch(target: String) {
      val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(target)
      runCatching { startActivity(intent) }.onFailure { failed() }
    }
    val target = preferredBrowser(preferred, browsers.keys)
    if (target != null) launch(target)
    else if (browsers.isEmpty()) failed()
    else {
      val packages = browsers.keys.toList()
      val labels = packages.map { "${browsers.getValue(it).loadLabel(packageManager)} ($it)" }
      android.app.AlertDialog.Builder(this).setTitle(R.string.choose_browser)
        .setItems(labels.toTypedArray()) { _, index -> launch(packages[index]) }
        .setNegativeButton(android.R.string.cancel, null).show()
    }
  }

  internal fun consumeAlert() {
    liveAlert = null
    intent.removeExtra(ALERT_EVENT)
    intent.removeExtra(ALERT_OWNER)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (intent.action != Intent.ACTION_VIEW) setIntent(intent)
    readAlert(intent)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val bars = SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK)
    enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
    pip = isInPictureInPictureMode
    readAlert(intent)
    setContent { LigaRoot(model, pip) }
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    pip = isInPictureInPictureMode
  }
}
