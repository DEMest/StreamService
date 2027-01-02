package ru.ligalive.android

import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import ru.ligalive.android.data.*
import okhttp3.ResponseBody.Companion.toResponseBody
import retrofit2.HttpException
import retrofit2.Response
import ru.ligalive.android.data.dto.EventFavoritesDto
import ru.ligalive.android.data.dto.FavoriteEventDto
import ru.ligalive.android.data.dto.PageDto
import ru.ligalive.android.data.dto.SubscriptionEventDto
import ru.ligalive.android.data.dto.FavoriteChangesDto
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.feed.ObserveScores
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.model.SavedTournament
import ru.ligalive.android.ui.*

class TournamentDemoTest {
  @get:Rule val compose = createComposeRule()

  @Test fun bookmarksSurviveRepositoryRecreationAndStayPrivate() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val access = Access()
    val api = object : Api by Network.create(BuildConfig.API, access) {
      override suspend fun updateFavorites(changes: FavoriteChangesDto): EventFavoritesDto {
        throw java.io.IOException("Без сети")
      }
    }
    val session = SessionManager(api, Vault(context), access)
    fun library() = LibraryRepository(context, api, session, LiveAlerts(context))
    val item = SavedTournament("android-player-demo", "Кубок")
    val owner = "test-${java.util.UUID.randomUUID()}"
    suspend fun offlineToggle() {
      val error = runCatching { library().favorite(owner, item) }.exceptionOrNull()
      assertEquals(Failure.Offline, (error as RepositoryException).failure)
    }
    runBlocking {
      offlineToggle()
      try {
        assertEquals(listOf(item), library().observe(owner).first().favorites)
        assertTrue(library().observe("other").first().favorites.isEmpty())
      } finally {
        offlineToggle()
      }
      assertTrue(library().observe(owner).first().favorites.isEmpty())
    }
  }

  @Test fun oldServerKeepsBookmarksUntilSyncIsAvailable() = runBlocking {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val owner = "compat-${java.util.UUID.randomUUID()}"
    val access = Access()
    var supported = false
    val item = SavedTournament("cup", "Кубок")
    val api = object : Api by Network.create(BuildConfig.API, access) {
      override suspend fun subscriptions(cursor: String?) =
        PageDto(listOf(SubscriptionEventDto("other", "Другой турнир")))
      override suspend fun updateFavorites(changes: FavoriteChangesDto): EventFavoritesDto {
        if (!supported) throw HttpException(Response.error<String>(404, "".toResponseBody()))
        assertEquals(owner, changes.viewer)
        assertEquals(listOf(item.id), changes.add)
        return EventFavoritesDto(owner, listOf(FavoriteEventDto(item.id, item.title)))
      }
    }
    fun repository() = LibraryRepository(context, api, SessionManager(api, Vault(context), access), LiveAlerts(context))
    repository().favorite(owner, item)
    repository().refresh(owner)
    val local = repository().observe(owner).first()
    assertTrue(local.localOnly)
    assertEquals(listOf(item), local.favorites)
    assertEquals("other", local.subscriptions.single().id)
    supported = true
    repository().refresh(owner)
    val synced = repository().observe(owner).first()
    assertFalse(synced.localOnly)
    assertTrue(synced.pendingAdds.isEmpty())
    assertEquals(listOf(item), synced.favorites)
  }

  @Test fun catalogToVenueAndReplay() {
    assumeTrue(BuildConfig.APPLICATION_ID.endsWith(".demo.ci"))
    val access = Access()
    val api = Network.create(BuildConfig.API, access)
    val session = SessionManager(api, Vault(InstrumentationRegistry.getInstrumentation().targetContext), access)
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val alerts = LiveAlerts(context)
    val following = LibraryViewModel(LibraryRepository(context, api, session, alerts), alerts)
    val repository = DefaultTournamentRepository(api, session)
    val scores = ObserveScores(DefaultFeedRepository(api, session))
    val catalog = TournamentViewModel(repository, scores)
    val tournament = TournamentViewModel(repository, scores)
    var id by mutableStateOf<String?>(null)
    var selected: Int? = -1
    var replay: Bout? = null
    compose.setContent {
      LigaTheme {
        key(id) {
          TournamentScreen(id, {}, { id = it }, { selected = it }, { replay = it }, { fail() }, following,
            if (id == null) catalog else tournament)
        }
      }
    }
    fun click(label: String) {
      val matcher = hasText(label) and hasClickAction()
      compose.onNode(matcher).performScrollTo().performClick()
    }
    // Не опрашиваем дерево Compose во время перестроения LazyColumn.
    // Первый ответ уже может содержать наш турнир до применения фильтра.
    compose.waitUntil(15000) { !catalog.ui.value.loading }
    val initial = compose.runOnIdle { catalog.ui.value }
    click("В эфире")
    compose.waitUntil(15000) {
      val filtered = catalog.ui.value
      filtered !== initial && !filtered.loading && filtered.events.any { it.id == "android-player-demo" }
    }
    compose.waitForIdle()
    click("Тестирование Android — Liga Live")
    compose.runOnIdle { assertEquals("android-player-demo", id) }
    compose.waitUntil(15000) { tournament.ui.value.detail != null }
    click("Мультивью · 4")
    compose.runOnIdle { assertNull(selected) }
    click("Ковёр 2")
    compose.runOnIdle { assertEquals(2, selected) }
    click("Записи · 4")
    click("№ 2")
    val archive = hasText("АРХИВ") and hasClickAction()
    compose.waitUntil(15000) {
      val row = tournament.ui.value.rows.singleOrNull()?.bout
      row?.venueNumber == 2 && row.recording != null
    }
    compose.onNode(archive).assertTextContains("Ковёр 2", substring = true)
    compose.onNode(archive).performScrollTo().performClick()
    compose.runOnIdle {
      val row = requireNotNull(replay)
      assertEquals(2, row.venueNumber)
      assertNotNull(row.recording)
      assertEquals(row.recording, row.video)
    }
  }
}
