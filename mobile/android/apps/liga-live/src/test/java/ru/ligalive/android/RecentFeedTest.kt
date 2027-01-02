package ru.ligalive.android

import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import ru.ligalive.android.data.*
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*

class RecentFeedTest {
  private val event = FeedEventDto("one", "Кубок", "Самбо", "RU-NVS", isLive = true)
  private val row = BoutDto("a", status = "live", redScore = 2, blueScore = 1, revision = 4,
    liked = true, likeCount = 1, redAthlete = AthleteDto("Иван", "Орлов", birthYear = 2010),
    hlsUrl = "/live", quad = 2)
  private val rows = listOf(event to listOf(row.copy(id = "b", status = "finished"),
    row, row, row.copy(id = "c", status = "waiting")))

  @Test fun combinesEventsAndFiltersWithoutLosingPlayerData() {
    val result = recentFeed(rows, Filters("орл ИВ", setOf("Самбо"), setOf("RU-NVS"), setOf(2010)))
    assertEquals(listOf("a", "b"), result.page.items.map { it.id })
    val first = result.page.items.first()
    assertEquals(event.id, first.eventId)
    assertTrue(first.like.liked)
    assertEquals(Video("/live", 2), first.video)
    assertEquals(Options(listOf("Самбо"), listOf("RU-NVS"), listOf(2010), true), result.localOptions)
    for (filter in listOf(Filters("Петров"), Filters(sports = setOf("Бокс")),
      Filters(regions = setOf("RU-MOW")), Filters(years = setOf(2011)))) {
      val empty = recentFeed(rows, filter)
      assertTrue(empty.page.items.isEmpty())
      assertEquals(result.localOptions, empty.localOptions)
    }
  }

  @Test fun finishedTournamentCannotKeepLiveCards() {
    val result = recentFeed(listOf(event.copy(isLive = false) to rows.single().second), Filters())
    assertEquals(listOf("b"), result.page.items.map { it.id })
  }

  @Test fun onlyMissingEndpointEnablesCompatibility() {
    fun request(code: Int): String = throw HttpException(Response.error<String>(code, "".toResponseBody()))
    assertNull(runBlocking { optionalEndpoint { request(404) } })
    for (code in listOf(401, 403, 429, 500)) {
      val error = assertThrows(HttpException::class.java) { runBlocking { optionalEndpoint { request(code) } } }
      assertEquals(code, error.code())
    }
  }
}
