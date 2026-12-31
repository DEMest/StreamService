package ru.ligalive.android

import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.toDomain
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.feed.ObserveScores
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.FeedRepository
import ru.ligalive.android.domain.repository.TournamentRepository
import ru.ligalive.android.ui.Selection
import ru.ligalive.android.ui.TournamentViewModel

class TournamentTest {
  private val card = TournamentDto(
    "e", "Кубок", "Самбо", "2026-03-10", "2026-03-11", level = "local",
    venues = listOf(MatDto(1), MatDto(2, "/live", 3)),
    catalog = CatalogDto("local", "broadcasting", disciplines = emptyList(), ageGroups = emptyList(),
      liveCount = 1, recordingCount = 1, boutCount = 3, finishedCount = 1)
  )

  @Test fun onlyAvailableCamerasOpenAndPendingDatesAreHidden() {
    val event = card.copy(datesPending = true).toDomain()
    assertNull(event.start)
    assertNull(event.end)
    assertEquals(listOf(2), event.mats.filter { it.streaming }.map { it.number })
    assertEquals(listOf("schedule", "matches", "results", "recordings"), event.sections)
  }

  @Test fun externalCardsOnlyRequestAvailableProtocols() {
    val info = card.catalog.copy(source = "historical", marker = "finished", liveCount = 0, recordingCount = 0)
    assertEquals(listOf("results"), card.copy(catalog = info).toDomain().sections)
    val upcoming = info.copy(source = "uww", marker = "upcoming")
    assertTrue(card.copy(catalog = upcoming).toDomain().sections.isEmpty())
    val published = upcoming.copy(categories = listOf(CategoryDto("x:y", "60 кг")))
    assertEquals(listOf("schedule", "matches"), card.copy(catalog = published).toDomain().sections)
  }

  @Test fun scheduleConflictReplacesOldPagesAndPreservesMatFilter() = runBlocking {
    val requests = mutableListOf<String?>()
    val repo = object : TournamentRepository {
      override suspend fun list(filters: Map<String, String>, cursor: String?) = error("unused")
      override suspend fun detail(id: String) = card.toDomain()
      override suspend fun rows(event: Tournament, section: String, mat: Int?, category: String?, cursor: String?): Page<TournamentRow> {
        assertEquals("schedule", section)
        assertEquals(2, mat)
        requests += cursor
        if (cursor != null) throw RepositoryException(Failure.Conflict, Exception("BOUT_FEED_CHANGED"))
        return if (requests.size == 1) Page(listOf(TournamentRow(label = "old")), "stale")
          else Page(listOf(TournamentRow(label = "new")), "fresh")
      }
    }
    val feed = object : FeedRepository {
      override fun scores(eventId: String) = emptyFlow<BoutUpdate>()
      override suspend fun page(filters: Filters, cursor: String?) = error("unused")
      override suspend fun options() = Options()
      override suspend fun like(bout: Bout) = error("unused")
    }
    val vm = TournamentViewModel(repo, ObserveScores(feed))
    val job = launch { vm.observe("e", emptyMap(), Selection("schedule", 2)) }
    try {
      withTimeout(3000) {
        vm.ui.first { it.cursor == "stale" }
        vm.request(true)
        val state = vm.ui.first { it.failure != null || it.cursor == "fresh" }
        assertNull(state.failure)
        assertEquals(listOf(null, "stale", null), requests)
        assertEquals("new", state.rows.single().label)
      }
    } finally {
      job.cancelAndJoin()
    }
  }
}
