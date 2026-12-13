package ru.ligalive.android

import kotlinx.coroutines.flow.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.FeedRepository
import ru.ligalive.android.ui.*

class FeedStateTest {
  private val bout = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Live, score = Score(0, 0),
    revision = 1, like = Like(false, 0))
  private val update = BoutUpdate("b", 2, Score(1, 0), BoutStatus.Live)
  private val liked = Like(true, 1)

  @Test fun feedOperationsKeepEventAndBoutIdentity() = runBlocking {
    val repository = object : FeedRepository {
      override suspend fun page(filters: Filters, cursor: String?) = error("Unexpected page")
      override suspend fun options() = error("Unexpected options")
      override suspend fun like(bout: Bout): Like {
        assertSame(this@FeedStateTest.bout, bout)
        return liked
      }
      override fun scores(eventId: String): Flow<BoutUpdate> {
        assertEquals(bout.eventId, eventId)
        return flowOf(update)
      }
    }
    assertEquals(liked, ToggleBoutLike(repository)(bout))
    assertEquals(update, ObserveScores(repository)(bout.eventId).single())
  }

  @Test fun lateLikePreservesScoreAndDoesNotChangeAnotherLiveBout() {
    val other = bout.copy(id = "other")
    val state = FeedUiState(bouts = listOf(bout), currentLive = other).withScore(update).withLike(bout.id, liked)
    assertEquals(bout.update(update).copy(like = liked), state.bouts.single())
    assertSame(other, state.currentLive)
    assertSame(state, state.withScore(update))
  }

  @Test fun liveBoutOutsideFeedReceivesScoresAndLikes() {
    val state = FeedUiState(currentLive = bout).withLike(bout.id, liked).withScore(update)
    assertEquals(bout.update(update).copy(like = liked), state.currentLive)
    assertTrue(state.bouts.isEmpty())
  }

  @Test fun detailPrefersNewerScoreAndRefreshClearsTemporaryLiveSelection() {
    val live = bout.update(update)
    val state = FeedUiState(bouts = listOf(bout), currentLive = live)
    assertSame(live, state.detail(bout.id))
    assertSame(live, FeedUiState(bouts = listOf(live), currentLive = bout).detail(bout.id))
    assertNull(state.detail("missing"))
    val page = FeedUpdate.Bouts(Page(listOf(bout), "next"))
    assertSame(live, state.withPage(page, true).currentLive)
    assertNull(state.withPage(page, false).currentLive)
  }

  @Test fun loadingAndFailureSuppressEmptyMessageAndPagination() {
    val state = FeedUiState(cursor = "next")
    assertTrue(state.showEmpty)
    assertEquals("next", state.nextPage)
    assertFalse(state.copy(bouts = listOf(bout)).showEmpty)
    for (blocked in listOf(state.copy(busy = true), state.copy(failure = UiFailure.Unknown))) {
      assertFalse(blocked.showEmpty)
      assertNull(blocked.nextPage)
    }
  }
}
