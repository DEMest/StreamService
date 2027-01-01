package ru.ligalive.android

import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.res.Configuration
import android.os.Build
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.*
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.account.LoadProfile
import ru.ligalive.android.domain.model.Discussion
import ru.ligalive.android.ui.DiscussionState
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import ru.ligalive.android.domain.model.SavedTournament

class ReleaseJourneyTest {
  @get:Rule val ui = createAndroidComposeRule<MainActivity>()

  private fun await(matcher: SemanticsMatcher): SemanticsNodeInteraction {
    try {
      ui.waitUntil(30_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    } catch (timeout: ComposeTimeoutException) {
      throw AssertionError("Не появился элемент: ${matcher.description}", timeout)
    }
    return ui.onAllNodes(matcher).onFirst()
  }

  private fun SemanticsNodeInteraction.activate() {
    performSemanticsAction(SemanticsActions.OnClick)
  }

  private fun closeSheet() {
    val close = hasText("Закрыть")
    await(close).activate()
    ui.waitUntil(10000) { ui.onAllNodes(close).fetchSemanticsNodes().isEmpty() }
  }

  private fun click(label: String) {
    val matcher = hasText(label) and hasClickAction()
    await(matcher).performScrollTo()
    await(matcher and isEnabled()).activate()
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
    ui.onNodeWithText("Войти").performScrollTo().activate()
    click("В эфире")
    click("Тестирование Android — Liga Live")
    click("В избранное")
    await(hasText("Убрать из избранного"))
    click("Подписаться")
    await(hasText("Отписаться"))
    await(isToggleable() and isEnabled()).performScrollTo().activate()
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
    // На низком экране LazyColumn ещё не создал вкладки и первую строку архива.
    ui.onAllNodes(hasScrollToIndexAction()).onFirst().performScrollToNode(hasText("Записи · 4"))
    click("Записи · 4")
    click("№ 2")
    val archive = hasText("АРХИВ") and hasText("Ковёр 2", substring = true) and hasClickAction()
    ui.onAllNodes(hasScrollToIndexAction()).onFirst().performScrollToIndex(2)
    await(archive).performScrollTo().activate()
    await(hasContentDescription("Комментарии")).performScrollTo().activate()
    await(hasText("Здесь пока нет сообщений"))
    // Второй зритель не авторизован. Проверяем приход обоих изменений до фоновой сверки.
    val access = Access()
    val api = Network.create(BuildConfig.API, access)
    val session = SessionManager(api, Vault(context), access)
    val repo = DiscussionRepository(api, session)
    val spectator = DiscussionState(repo, Discussion.Comments(item.id, "mat-2-bout-0"),
      LoadProfile(DefaultAccountRepository(api, session)))
    runBlocking {
      val observer = launch(Dispatchers.Main) { spectator.observe() }
      try {
        ui.waitUntil(10000) { spectator.ready }
        await(hasSetTextAction()).performTextInput("Replay test")
        await(hasText("Отправить") and isEnabled()).activate()
        ui.waitUntil(10000) { spectator.rows.singleOrNull()?.text == "Replay test" }
        assertFalse(spectator.rows.single().mine)
        await(hasText("Удалить")).activate()
        await(hasText("Удалить комментарий?"))
        ui.onAllNodesWithText("Удалить").onLast().activate()
        await(hasText("Здесь пока нет сообщений"))
        ui.waitUntil(10000) { spectator.rows.isEmpty() }
      } finally {
        observer.cancelAndJoin()
      }
    }
    closeSheet()
    await(hasContentDescription("Назад")).activate()
    click("Ковёр 2")
    click("  Чат эфира")
    await(hasText("Здесь пока нет сообщений"))
    await(hasText("Вы пишете как Зритель стенда"))
    ui.onAllNodes(hasSetTextAction()).assertCountEquals(1)
    ui.onNode(hasSetTextAction()).performTextInput("Live test")
    await(hasText("Отправить") and isEnabled()).activate()
    await(hasText("Live test") and !hasSetTextAction())
    await(hasText("Зритель стенда")).assertIsDisplayed()
    closeSheet()
    await(hasContentDescription("На весь экран")).activate()
    val activity = ui.activity
    ui.waitUntil(15000) { activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE }
    await(hasContentDescription("PiP")).activate()
    ui.waitUntil(15000) { activity.isInPictureInPictureMode }
    ui.runOnUiThread { activity.finishAndRemoveTask() }
  }
}
