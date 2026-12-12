package ru.ligalive.android

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import ru.ligalive.android.data.Access
import ru.ligalive.android.data.Network
import org.junit.Test
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.json
import ru.ligalive.android.domain.model.*

class BroadcastTest {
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
