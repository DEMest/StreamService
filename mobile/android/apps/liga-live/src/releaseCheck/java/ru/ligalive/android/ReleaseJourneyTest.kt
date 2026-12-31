package ru.ligalive.android

import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.res.Configuration
import android.os.Build
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import ru.ligalive.android.domain.model.SavedTournament

class ReleaseJourneyTest {
  @get:Rule val ui = createAndroidComposeRule<MainActivity>()

  private fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
    ui.waitUntil(30_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    return ui.onAllNodes(matcher).onFirst()
  }

  private fun click(label: String) {
    val matcher = hasText(label) and hasClickAction()
    await(matcher).performScrollTo()
    await(matcher and isEnabled()).performClick()
  }

  @Test fun loginFollowWatchAndEnterPip() {
    val runner = InstrumentationRegistry.getInstrumentation()
    val context = runner.targetContext
    require(context.packageName == "ru.ligalive.android.release.demo.ci")
    val secret = requireNotNull(InstrumentationRegistry.getArguments().getString("viewerPassword"))
    if (Build.VERSION.SDK_INT >= 33) {
      runner.uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
    }
    await(hasSetTextAction()).performTextInput("viewer@example.org")
    ui.onAllNodes(hasSetTextAction())[1].performTextInput(secret)
    ui.onNodeWithText("Войти").performScrollTo().performClick()
    click("В эфире")
    click("Тестирование Android — Liga Live")
    click("В избранное")
    await(hasText("Убрать из избранного"))
    click("Подписаться")
    await(hasText("Отписаться"))
    await(isToggleable() and isEnabled()).performScrollTo().performClick()
    val jobs = requireNotNull(context.getSystemService(JobScheduler::class.java))
    ui.waitUntil(10000) { jobs.allPendingJobs.any { it.extras.containsKey(ALERT_OWNER) } }
    val owner = jobs.allPendingJobs.first { it.extras.containsKey(ALERT_OWNER) }.extras.getString(ALERT_OWNER)!!
    val alerts = LiveAlerts(context)
    val item = SavedTournament("android-player-demo", "Тестирование Android — Liga Live", true)
    alerts.notify(owner, item)
    val manager = requireNotNull(context.getSystemService(NotificationManager::class.java))
    ui.waitUntil(10000) { manager.activeNotifications.any { it.tag == item.id } }
    click("Отписаться")
    ui.waitUntil(10000) { manager.activeNotifications.none { it.tag == item.id } }
    click("Ковёр 2")
    await(hasContentDescription("На весь экран")).performClick()
    val activity = ui.activity
    ui.waitUntil(15000) { activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE }
    await(hasContentDescription("PiP")).performClick()
    ui.waitUntil(15000) { activity.isInPictureInPictureMode }
  }
}
