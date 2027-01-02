package ru.ligalive.android

import androidx.lifecycle.SavedStateHandle
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.broadcast.*
import ru.ligalive.android.domain.feed.ObserveScores
import ru.ligalive.android.domain.repository.BroadcastRepository
import ru.ligalive.android.domain.repository.FeedRepository
import ru.ligalive.android.ui.broadcast.BroadcastViewModel
import ru.ligalive.android.ui.broadcast.BroadcastState
import ru.ligalive.android.ui.broadcast.playbackTargets
import ru.ligalive.android.ui.broadcast.playbackSources
import org.junit.Assert.*
import ru.ligalive.android.data.Access
import ru.ligalive.android.data.Network
import org.junit.Test
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.json
import ru.ligalive.android.domain.model.*

class BroadcastTest {
  @Test fun oneDecoderPerSourceRegardlessOfQuadOrOrder() {
    val mats = (1..4).map { BroadcastMat(it, Video("/shared", it), null, emptyList()) }
    assertEquals(mats.reversed(), playbackSources(mats.reversed()).values.single())
    assertEquals(4, playbackSources(mats.map { it.copy(video = Video("/mat/${it.number}")) }).size)
  }

  @Test fun multiviewRetainsEventAndMatAcrossRefreshAndRestore() = runBlocking {
    val saved = SavedStateHandle(mapOf("eventId" to "volkov", "mat" to 1))
    val requests = mutableListOf<String?>()
    val repo = object : BroadcastRepository {
      override suspend fun live(eventId: String?): Broadcast {
        requests.add(eventId)
        val id = eventId ?: "kozlov"
        return Broadcast(id, listOf(2, 1).map { BroadcastMat(it, Video("/$id/$it"), null, emptyList()) })
      }
    }
    val feed = object : FeedRepository {
      override fun scores(eventId: String) = emptyFlow<BoutUpdate>()
      override suspend fun page(filters: Filters, cursor: String?) = error("unused")
      override suspend fun options() = error("unused")
      override suspend fun like(bout: Bout) = error("unused")
    }
    repeat(2) { index ->
      val vm = BroadcastViewModel(LoadBroadcast(repo), ObserveScores(feed), saved)
      val job = launch(start = CoroutineStart.UNDISPATCHED) { vm.observe() }
      assertEquals("/volkov/1", vm.ui.value.selected?.video?.hlsUrl)
      assertEquals(index == 1, vm.ui.value.expanded)
      vm.open(1)
      vm.retry()
      yield()
      assertEquals("/volkov/1", vm.ui.value.selected?.video?.hlsUrl)
      job.cancelAndJoin()
    }
    assertTrue(requests.size >= 3)
    assertTrue(requests.all { it == "volkov" })
  }

  @Test fun miniPlayerUsesSelectedMatUntilItsStreamEnds() {
    val mat = BroadcastMat(2, Video("/live", 3), null, emptyList())
    val event = Broadcast("e", listOf(mat.copy(number = 1), mat))
    val state = BroadcastState(broadcast = event, number = 2)
    assertEquals(mat, state.returnMat)
    assertNull(state.copy(broadcast = null).returnMat)
    assertNull(state.copy(broadcast = event.copy(mats = listOf(mat.copy(video = null)))).returnMat)
  }

  @Test fun limitsGridAndKeepsOnlySelectedQuadWhenExpanded() {
    val mats = (1..6).map { BroadcastMat(it, Video("/composite", it % 4 + 1), null, emptyList()) }
    val state = BroadcastState(broadcast = Broadcast("e", mats), number = 3)
    val visible = listOf(1, 2, 3, 4, 0, 5)
    assertEquals(listOf(2, 3, 4, 5), playbackTargets(state, true, visible).map { it.number })
    assertSame(mats[2], playbackTargets(state, false, visible).single())
    assertTrue(playbackTargets(state.copy(number = 9), false, visible).isEmpty())
  }

  @Test fun refreshMergesOnlyMatchingMatBoutAndTournament() {
    val old = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Live, score = Score(4, 2),
      revision = 4, like = Like(false, 0))
    val clock = PeriodClock(2, 30000, false, 1)
    val mat = BroadcastMat(1, null, old, emptyList(), clock)
    val state = BroadcastState(Broadcast("e", listOf(mat)), number = 1, expanded = true)
    val stale = mat.copy(current = old.copy(revision = 3), clock = null)
    val fresh = Broadcast("e", listOf(stale))
    assertEquals(mat, state.refreshed(fresh).selected)
    assertEquals(stale, state.refreshed(fresh.copy(eventId = "other")).selected)
    val next = stale.copy(current = old.copy(id = "next"))
    assertEquals(next, state.refreshed(Broadcast("e", listOf(next))).selected)
    val missing = state.refreshed(Broadcast("e", listOf(mat.copy(number = 2))))
    assertNull(missing.selected)
    assertFalse(missing.expanded)
    assertEquals(1, missing.number)
  }

  @Test fun refreshIsRequestedWhenLiveMembershipChanges() {
    val bout = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Live, score = Score(1, 0),
      revision = 1, like = Like(false, 0))
    val event = Broadcast("e", listOf(BroadcastMat(1, null, bout, emptyList())))
    val score = BoutUpdate("b", 2, Score(2, 0), BoutStatus.Live)
    assertFalse(event.applyUpdate(score).refresh)
    assertTrue(event.applyUpdate(score.copy(id = "next")).refresh)
    val finish = event.applyUpdate(score.copy(status = BoutStatus.Finished))
    assertTrue(finish.refresh)
    assertNull(finish.broadcast.mats.single().current)
  }

  @Test fun liveEventContract() {
    val base = System.getenv("LIGA_TEST_API")
    org.junit.Assume.assumeTrue(!base.isNullOrEmpty())
    val api = Network.create(requireNotNull(base), Access())
    runBlocking {
      val id = api.liveEvents().items.firstOrNull()?.id ?: return@runBlocking
      val event = api.event(id)
      val mats = event.venues.map { it.number }
      val rows = api.eventBouts(id, null).items
      rows.forEach { row ->
        val bout = row.copy(eventId = event.id, title = event.title, sport = event.sport).toDomain()
        assertTrue(bout.venueNumber in mats)
      }
      api.scoreboard(id, null).items.forEach { row ->
        val update = row.toDomain()
        if (update.status == BoutStatus.Live) assertNotNull(update.clock)
      }
    }
  }

  @Test fun clockCountsDownOnlyWhenRunning() {
    val clock = PeriodClock(2, 180000, true, 9000)
    assertEquals(180L, clock.seconds(9000))
    assertEquals(179L, clock.seconds(10001))
    assertEquals(0L, clock.seconds(200000))
    assertEquals(180L, clock.copy(running = false).seconds(200000))
  }

  @Test fun acceptsClockSnapshotAtSameRevisionAndRejectsLateScores() {
    val bout = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Live,
      score = Score(2, 3), revision = 4, like = Like(false, 0))
    val mat = BroadcastMat(2, null, bout, emptyList())
    val update = json.decodeFromString<ScoreDto>("""
      {"id":"b","revision":4,"redScore":2,"blueScore":3,"status":"live",
       "clock":{"period":2,"durationSeconds":180,"remainingMs":99000,"running":false}}
    """).toDomain()
    val synced = mat.applyScore(update)
    assertEquals(2, synced.clock?.period)
    assertSame(synced, synced.applyScore(update.copy(revision = 3)))
    assertNull(synced.applyScore(update.copy(revision = 5, status = BoutStatus.Finished)).current)
  }
}
