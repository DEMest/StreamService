package ru.ligalive.android

import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import ru.ligalive.android.data.dto.FavoriteChangesDto
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import android.app.job.JobScheduler
import android.content.res.Configuration
import android.os.Build
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import androidx.lifecycle.Lifecycle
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

  private fun await(matcher: SemanticsMatcher, step: String = "Ожидание"): SemanticsNodeInteraction {
    try {
      ui.waitUntil(30_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
    } catch (timeout: ComposeTimeoutException) {
      throw AssertionError("$step. Не появился элемент: ${matcher.description}", timeout)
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
    val window = ui.activity.window
    await(hasSetTextAction())
    ui.runOnIdle { assertTrue(window.attributes.flags and FLAG_SECURE != 0) }
    click("Забыли пароль?")
    await(hasText("Восстановление пароля"))
    click("У меня есть ссылка")
    await(hasText("Ссылка из письма"))
    await(hasSetTextAction()).performTextReplacement("https://example.org/profile#resetPassword=invalid")
    await(hasText("Сохранить пароль") and hasClickAction()).assertIsNotEnabled()
    click("Вернуться ко входу")
    await(hasText("Вход"))
    ui.onAllNodes(hasSetTextAction())[0].performTextInput("viewer@example.org")
    ui.onAllNodes(hasSetTextAction())[1].performTextInput(secret)
    ui.onNodeWithText("Войти").performScrollTo().activate()
    await(hasContentDescription("Профиль"))
    ui.runOnIdle { assertEquals(0, window.attributes.flags and FLAG_SECURE) }
    // Отдельный клиент стенда не изменяет refresh-токен приложения.
    val photoAccess = Access()
    val photoApi = Network.create(BuildConfig.API, photoAccess)
    val account = DefaultAccountRepository(photoApi, SessionManager(photoApi, Vault(context), photoAccess))
    runBlocking {
      photoAccess.token = requireNotNull(photoApi.login(mapOf("login" to "viewer@example.org", "password" to secret)).accessToken)
      val photo = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888)
      for (color in listOf(android.graphics.Color.RED, android.graphics.Color.BLUE)) {
        photo.eraseColor(color)
        val jpeg = ByteArrayOutputStream().use { out ->
          check(photo.compress(Bitmap.CompressFormat.JPEG, 90, out))
          out.toByteArray()
        }
        account.setAvatar(jpeg)
        val bytes = account.avatar()
        val pixel = BitmapFactory.decodeByteArray(bytes, 0, bytes.size).getPixel(0, 0)
        assertEquals(color == android.graphics.Color.BLUE, android.graphics.Color.blue(pixel) > 200)
      }
    }
    await(hasContentDescription("Профиль")).activate()
    await(hasContentDescription("Фото профиля"))
    click("Безопасность аккаунта")
    await(hasText("Сменить пароль"))
    ui.runOnIdle { assertTrue(window.attributes.flags and FLAG_SECURE != 0) }
    ui.onNodeWithText("Сменить почту").assertDoesNotExist()
    ui.onNodeWithText("Получить новые резервные коды").assertDoesNotExist()
    click("Сменить пароль")
    await(hasText("Отправить ссылку") and hasClickAction()).assertIsEnabled()
    click("У меня есть ссылка")
    await(hasText("Ссылка из письма"))
    await(hasText("Сохранить пароль") and hasClickAction()).assertIsNotEnabled()
    click("Назад")
    await(hasText("Безопасность аккаунта"))
    click("Назад")
    await(hasContentDescription("Фото профиля"))
    click("Устройства и сеансы")
    await(hasText("Это устройство"))
    click("Назад")
    await(hasContentDescription("Фото профиля"))
    click("Удалить фото")
    await(hasText("Удалить фото профиля?"))
    await(hasText("Удалить фото") and hasAnyAncestor(isDialog()) and isEnabled()).activate()
    await(hasText("Добавить фото"))
    runBlocking { assertNull(account.profile().avatarUrl) }
    click("Изменить имя")
    ui.onNode(hasSetTextAction()).performTextReplacement("Анна на трибуне")
    await(hasText("Сохранить") and isEnabled()).activate()
    await(hasText("Анна на трибуне") and !hasSetTextAction())
    click("Выйти")
    await(hasText("Выйти из аккаунта?"))
    await(hasText("Отмена")).activate()
    ui.waitUntil(10000) { ui.onAllNodes(hasText("Выйти из аккаунта?")).fetchSemanticsNodes().isEmpty() }
    await(hasText("Анна на трибуне"))
    click("Выйти")
    await(hasText("Выйти на этом устройстве")).activate()
    await(hasText("Вход"))
    ui.onAllNodesWithText("Анна на трибуне").assertCountEquals(0)
    await(hasSetTextAction()).performTextInput("viewer@example.org")
    ui.onAllNodes(hasSetTextAction())[1].performTextInput(secret)
    click("Войти")
    await(hasContentDescription("Лента")).activate()
    await(hasContentDescription("Поиск")).activate()
    await(hasSetTextAction()).performTextReplacement("no-such-athlete-220")
    await(hasText("Схваток пока нет"))
    await(hasSetTextAction()).performTextReplacement("Волков")
    await(hasText("Волков", substring = true) and !hasSetTextAction())
    await(hasContentDescription("Поиск")).activate()
    await(hasText("Спорт")).activate()
    await(hasText("Вольная борьба") and hasClickAction()).activate()
    await(hasText("Применить")).activate()
    await(hasText("Спорт · 1"))
    await(hasContentDescription("Афиша")).activate()
    click("В эфире")
    click("Тестирование Android — Liga Live")
    click("В избранное")
    await(hasText("Убрать из избранного"))
    val eventId = "android-player-demo"
    val linkActivity = ui.activity
    fun openLink(link: SiteLink) {
      ui.runOnUiThread {
        linkActivity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link.url), linkActivity, MainActivity::class.java))
      }
    }
    runBlocking {
      val other = withTimeout(15000) {
        while (photoApi.favorites().items.none { it.id == eventId }) delay(200)
        photoApi.favorites()
      }
      photoApi.updateFavorites(FavoriteChangesDto(other.viewer, emptyList(), listOf(eventId)))
    }
    ui.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
    ui.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
    click("В избранное")
    await(hasText("Убрать из избранного"))
    openLink(SiteLink.Fight(eventId, "mat-2-bout-0"))
    await(hasContentDescription("Комментарии"))
    await(hasContentDescription("Поделиться"))
    val slug = if (InstrumentationRegistry.getArguments().getString("playerMode") == "composite") "composite" else "mat-1"
    openLink(SiteLink.Stream("player-demo", slug))
    await(hasText(slug))
    await(hasText("Авто", substring = true), "Проигрыватель канала")
    openLink(SiteLink.Live(eventId, 2))
    await(hasText("Ковёр 2"))
    await(hasText("Эфир") and isSelected())
    openLink(SiteLink.Event(eventId))
    await(hasText("Убрать из избранного"))
    click("Подписаться")
    await(hasText("Отписаться"))
    await(isToggleable() and isEnabled()).performScrollTo().activate()
    val jobs = requireNotNull(context.getSystemService(JobScheduler::class.java))
    ui.waitUntil(10000) { jobs.allPendingJobs.any { it.extras.containsKey(ALERT_OWNER) } }
    val owner = jobs.allPendingJobs.first { it.extras.containsKey(ALERT_OWNER) }.extras.getString(ALERT_OWNER)!!
    val alerts = LiveAlerts(context)
    val item = SavedTournament("android-player-demo", "Тестирование Android — Liga Live", true)
    val manager = requireNotNull(context.getSystemService(NotificationManager::class.java))
    val library = LibraryRepository(context, photoApi, SessionManager(photoApi, Vault(context), photoAccess), alerts)
    fun setLive(state: String) {
      val connection = java.net.URL("http://127.0.0.1:3101/demo/live/$state").openConnection() as java.net.HttpURLConnection
      try {
        connection.instanceFollowRedirects = false
        connection.requestMethod = "POST"
        connection.connectTimeout = 5000
        connection.readTimeout = 5000
        connection.setRequestProperty("X-Demo-Password", secret)
        assertEquals(204, connection.responseCode)
      } finally {
        connection.disconnect()
      }
    }
    await(isToggleable() and isOff() and isEnabled()).performScrollTo().activate()
    ui.waitUntil(20000) { manager.activeNotifications.any { it.id == SIGNAL_ID &&
      it.notification.extras.getCharSequence(android.app.Notification.EXTRA_TEXT)?.toString() ==
        context.getString(R.string.push_ready) } }
    ui.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
    try {
      setLive("off")
      runBlocking {
        withTimeout(20000) {
          library.observe(owner).first { saved -> saved.subscriptions.any { it.id == item.id && !it.live } }
        }
      }
      assertFalse(manager.activeNotifications.any { it.tag == item.id })
    } finally {
      setLive("on")
    }
    runBlocking {
      withTimeout(20000) {
        while (manager.activeNotifications.none { it.tag == item.id }) delay(100)
      }
    }
    ui.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
    val launched = ui.activity
    val originalIntent = launched.intent
    manager.activeNotifications.first { it.tag == item.id }.notification.contentIntent.send()
    await(hasText("Эфир") and isSelected())
    await(hasText("Ковёр 2"))
    // ActivityScenario сопоставляет последующие переходы по исходному Intent.
    // После обработки уведомления возвращаем его до поворота экрана и PiP.
    ui.runOnUiThread { launched.intent = originalIntent }
    await(hasContentDescription("Афиша")).activate()
    click("Тестирование Android — Liga Live")
    await(hasText("Убрать из избранного"))
    click("Отписаться")
    ui.waitUntil(10000) { manager.activeNotifications.none { it.tag == item.id || it.id == SIGNAL_ID } }
    // На низком экране LazyColumn ещё не создал вкладки и первую строку архива.
    ui.onAllNodes(hasScrollToIndexAction()).onFirst().performScrollToNode(hasText("Записи · 4"))
    click("Записи · 4")
    ui.onAllNodes(hasScrollToIndexAction()).onFirst().performScrollToIndex(2)
    click("№ 2")
    val archive = hasText("АРХИВ") and hasText("Ковёр 2", substring = true) and hasClickAction()
    ui.onAllNodes(hasScrollToIndexAction()).onFirst().performScrollToIndex(2)
    await(archive).performScrollTo().activate()
    await(hasContentDescription("Комментарии")).performScrollTo().activate()
    await(hasText("Здесь пока нет сообщений"), "Открытие комментариев")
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
        await(hasText("Удалить") and isEnabled()).activate()
        await(hasText("Удалить комментарий?"))
        val confirmation = isDialog() and hasAnyDescendant(hasText("Удалить комментарий?"))
        await(hasText("Удалить") and hasAnyAncestor(confirmation) and isEnabled()).activate()
        ui.waitUntil(10000) { ui.onAllNodesWithText("Удалить комментарий?").fetchSemanticsNodes().isEmpty() }
        await(hasText("Здесь пока нет сообщений"), "Подтверждение удаления комментария")
        ui.waitUntil(10000) { spectator.rows.isEmpty() }
      } finally {
        observer.cancelAndJoin()
      }
    }
    closeSheet()
    await(hasContentDescription("Назад")).activate()
    click("Ковёр 2")
    click("  Чат эфира")
    await(hasText("Здесь пока нет сообщений"), "Открытие чата эфира")
    await(hasText("Вы пишете как Анна на трибуне"))
    ui.onAllNodes(hasSetTextAction()).assertCountEquals(1)
    ui.onNode(hasSetTextAction()).performTextInput("Live test")
    await(hasText("Отправить") and isEnabled()).activate()
    await(hasText("Live test") and !hasSetTextAction())
    await(hasText("Анна на трибуне")).assertIsDisplayed()
    closeSheet()
    await(hasContentDescription("На весь экран")).activate()
    val activity = ui.activity
    ui.waitUntil(15000) { activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE }
    await(hasContentDescription("PiP")).activate()
    ui.waitUntil(15000) { activity.isInPictureInPictureMode }
    ui.runOnUiThread { activity.finishAndRemoveTask() }
  }
}
