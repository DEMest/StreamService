package ru.ligalive.android

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.Modifier
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*
import ru.ligalive.android.ui.broadcast.BroadcastGrid
import ru.ligalive.android.ui.broadcast.MatGrid
import ru.ligalive.android.ui.broadcast.BroadcastState
import ru.ligalive.android.ui.detail.BoutBackCard
import ru.ligalive.android.ui.detail.Moments
import ru.ligalive.android.ui.detail.BoutVideo

class LigaUiTest {
  @get:Rule val compose = createComposeRule()

  private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
  private fun text(id: Int) = compose.onNodeWithText(context.getString(id))
  private val bout = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Finished,
    score = Score(3, 1), revision = 2, like = Like(false, 0))

  @Test fun emailCodeIsMaskedAndRequiresSixDigits() {
    var verified: String? = null
    val challenge = EmailChallenge("challenge", "client", "a***@example.org")
    compose.setContent {
      LigaTheme {
        Auth(AuthUiState(stage = Stage.Login, challenge = challenge), {}, {}, {}, { _, _, _ -> },
          onVerify = { code, _ -> verified = code })
      }
    }
    val field = compose.onNode(hasSetTextAction())
    field.performTextInput("12345")
    text(R.string.login).assertIsNotEnabled()
    field.performTextInput("6")
    field.assert(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsProperties.Password))
    text(R.string.login).performScrollTo().assertIsEnabled().performClick()
    compose.runOnIdle { assertEquals("123456", verified) }
  }

  @Test fun loginRequiresValidEmailAndPassword() {
    var login: String? = null
    compose.setContent {
      LigaTheme {
        Auth(AuthUiState(stage = Stage.Login), {}, {}, {}, { email, _, _ -> login = email })
      }
    }
    text(R.string.login).assertIsNotEnabled()
    val fields = compose.onAllNodes(hasSetTextAction())
    fields[0].performTextInput("test@example.org")
    text(R.string.login).assertIsNotEnabled()
    fields[1].performTextInput("example-only")
    text(R.string.login).performScrollTo().assertIsEnabled().performClick()
    compose.runOnIdle { assertEquals("test@example.org", login) }
  }

  @Test fun consentRequiresExplicitAgreement() {
    var accepted = false
    compose.setContent {
      LigaTheme { Auth(AuthUiState(stage = Stage.Consent), {}, { accepted = true }, {}, { _, _, _ -> }) }
    }
    text(R.string.continue_button).assertIsNotEnabled()
    compose.onNode(isToggleable()).performClick()
    text(R.string.continue_button).performClick()
    compose.runOnIdle { assertTrue(accepted) }
  }

  @Test fun feedDistinguishesLoadingErrorEmptyAndContent() {
    val state = mutableStateOf(FeedUiState(busy = true))
    var retries = 0
    var opened: String? = null
    compose.setContent {
      LigaTheme {
        Feed(state.value, {}, { _, _ -> }, { retries++ }, {}, {}, { opened = it }, {})
      }
    }
    text(R.string.empty_feed).assertDoesNotExist()
    compose.runOnIdle { state.value = FeedUiState(failure = UiFailure.Offline) }
    text(R.string.error_offline).assertIsDisplayed()
    text(R.string.empty_feed).assertDoesNotExist()
    text(R.string.retry).performClick()
    compose.runOnIdle {
      assertEquals(1, retries)
      state.value = FeedUiState()
    }
    text(R.string.empty_feed).assertIsDisplayed()
    compose.runOnIdle { state.value = FeedUiState(bouts = listOf(bout)) }
    compose.onNodeWithText(bout.title).performClick()
    compose.runOnIdle { assertEquals(bout.id, opened) }
  }

  @Test fun selectedFilterIsAppliedOnlyOnConfirmation() {
    var selection: Set<String>? = null
    compose.setContent {
      LigaTheme {
        Feed(FeedUiState(options = Options(sports = listOf("Самбо"))), {},
          { _, values -> selection = values }, {}, {}, {}, {}, {})
      }
    }
    text(R.string.sport).performClick()
    compose.onNodeWithText("Самбо").performClick()
    compose.runOnIdle { assertNull(selection) }
    text(R.string.apply_filters).performClick()
    compose.runOnIdle { assertEquals(setOf("Самбо"), selection) }
  }

  @Test fun liveDiscussionStaysBelowVideoOnNarrowPhone() {
    val live = bout.copy(status = BoutStatus.Live,
      live = Video("/api/v1/public/orgs/demo/streams/mat/live/hls/master.m3u8"))
    compose.setContent {
      LigaTheme {
        CompositionLocalProvider(LocalDensity provides Density(1f, 1.3f)) {
          Column(Modifier.requiredSize(300.dp, 320.dp).testTag("card")) {
            BoutVideo(live, null, false, false, {}, {}, {})
          }
        }
      }
    }
    val card = compose.onNodeWithTag("card").fetchSemanticsNode().boundsInRoot
    val chat = compose.onNodeWithContentDescription(context.getString(R.string.chat_action))
      .assertIsDisplayed().fetchSemanticsNode().boundsInRoot
    assertTrue(chat.top >= card.top + card.width * 9 / 16)
  }

  @Test fun archiveHighlightPassesExactSeekOffset() {
    var offset: Long? = null
    compose.setContent {
      LigaTheme {
        BoutBackCard(bout.copy(recording = Video("/vod")), Moments.Ready(listOf(Highlight(2, 4100))),
          {}, { offset = it }, {})
      }
    }
    compose.onNodeWithContentDescription(context.getString(R.string.watch_highlight)).performClick()
    compose.runOnIdle { assertEquals(4100L, offset) }
  }

  private fun showGrid(width: Int, height: Int, fontScale: Float) {
    val mats = (1..4).map { BroadcastMat(it, null, bout, listOf(ScheduledBout(bout, null))) }
    val state = BroadcastState(Broadcast("e", mats), loading = false, number = 1)
    compose.setContent {
      LigaTheme {
        CompositionLocalProvider(LocalDensity provides Density(1f, fontScale)) {
          Box(Modifier.requiredSize(width.dp, height.dp)) {
            BroadcastGrid(state, mats.first(), rememberLazyGridState(), emptyMap(), {}, {})
          }
        }
      }
    }
  }

  @Test fun waitingVideoKeepsMessageAndBrandOnPhone() {
    compose.setContent {
      LigaTheme {
        CompositionLocalProvider(LocalDensity provides Density(1f, 1.3f)) {
          Box(Modifier.requiredSize(288.dp, 162.dp)) {
            VideoPlaceholder(androidx.compose.ui.res.stringResource(R.string.waiting_start), inset = Dimens.buttonHeight)
          }
        }
      }
    }
    text(R.string.waiting_start).assertIsDisplayed()
    compose.onNodeWithContentDescription(context.getString(R.string.app_name)).assertIsDisplayed()
  }

  @Test fun compactGridKeepsFourMatsAndOpensSchedule() {
    showGrid(288, 260, 1.3f)
    for (number in 1..4) {
      compose.onNodeWithText(context.getString(R.string.mat_title, number)).assertIsDisplayed()
    }
    text(R.string.scoreboard).assertIsDisplayed().performClick()
    text(R.string.waiting).assertIsDisplayed()
  }

  @Test fun wideGridPlacesScheduleBesideVideo() {
    showGrid(960, 470, 1f)
    val tile = compose.onNodeWithText(context.getString(R.string.mat_title, 2))
    val queue = text(R.string.waiting)
    assertTrue(queue.getUnclippedBoundsInRoot().left > tile.getUnclippedBoundsInRoot().right)
  }

  @Test fun multiviewCanOpenMatWithoutVideo() {
    val mat = BroadcastMat(3, null, null, emptyList())
    val state = BroadcastState(Broadcast("e", listOf(mat)), loading = false, number = 3)
    var selected: Int? = null
    compose.setContent {
      LigaTheme {
        MatGrid(state, rememberLazyGridState(), emptyMap(), open = { selected = it },
          sound = {}, modifier = Modifier)
      }
    }
    text(R.string.waiting_live).assertIsDisplayed()
    compose.onNodeWithText(context.getString(R.string.mat_title, 3)).performClick()
    compose.runOnIdle { assertEquals(3, selected) }
  }
}
