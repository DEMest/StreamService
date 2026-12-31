package ru.ligalive.android

import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.feed.ObserveScores
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.ui.*

class TournamentDemoTest {
  @get:Rule val compose = createComposeRule()

  @Test fun catalogToVenueAndReplay() {
    assumeTrue(BuildConfig.APPLICATION_ID.endsWith(".demo.ci"))
    val access = Access()
    val api = Network.create(BuildConfig.API, access)
    val session = SessionManager(api, Vault(InstrumentationRegistry.getInstrumentation().targetContext), access)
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
          TournamentScreen(id, {}, { id = it }, { selected = it }, { replay = it }, { fail() },
            if (id == null) catalog else tournament)
        }
      }
    }
    fun click(label: String) {
      val matcher = hasText(label) and hasClickAction()
      compose.onNode(matcher).performScrollTo().performClick()
    }
    click("В эфире")
    // Ждём ответа API без обхода дерева Compose во время отрисовки.
    compose.waitUntil(15000) { catalog.ui.value.events.isNotEmpty() }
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
