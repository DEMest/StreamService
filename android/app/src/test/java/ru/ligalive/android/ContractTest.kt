package ru.ligalive.android

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.*

class ContractTest {
  private val card = """{"id":"b","eventId":"e","title":"Кубок","sport":"Самбо","status":"live",
    "redScore":1,"blueScore":2,"revision":3,"liked":false,"likeCount":4,
    "hlsUrl":"/api/live.m3u8?key=test","quad":2,"recentActions":[]}"""

  @Test fun repeatedFiltersAndCursor() {
    MockWebServer().use { server ->
      server.enqueue(MockResponse().setBody("""{"items":[$card],"nextCursor":"second"}"""))
      val api = Network.create(server.url("/").toString(), Access())
      val page = runBlocking {
        api.page("Орлов", listOf("Самбо", "Борьба"), listOf("RU-NVS"), listOf(2010, 2012), "first")
      }
      val request = server.takeRequest()
      assertEquals("app", request.getHeader("X-Client"))
      val url = requireNotNull(request.requestUrl)
      assertEquals("/v1/public/bouts", url.encodedPath)
      assertEquals(listOf("Самбо", "Борьба"), url.queryParameterValues("sport"))
      assertEquals(listOf("2010", "2012"), url.queryParameterValues("birthYear"))
      assertEquals("first", url.queryParameter("cursor"))
      assertEquals("second", page.nextCursor)
      assertEquals(Video("/api/live.m3u8?key=test", 2), page.items.single().video)
    }
  }

  @Test fun ignoresStaleScoresAndNeverPlaysNextBoutForArchive() {
    val live = json.decodeFromString<Bout>(card)
    assertSame(live, live.update(Score("b", 2, 0, 0, "waiting")))
    val finished = live.update(Score("b", 4, 4, 2, "finished"))
    assertEquals(4, finished.redScore)
    assertNull(finished.video)
    val recording = Video("https://cdn.example.org/vod.m3u8")
    assertEquals(recording, finished.copy(recording = recording).video)
    assertNull(live.copy(status = "waiting").video)
  }

  @Test fun registrationIncludesConsent() {
    MockWebServer().use { server ->
      server.enqueue(MockResponse().setResponseCode(202).setBody("""{"ok":true}"""))
      val api = Network.create(server.url("/").toString(), Access())
      runBlocking { api.register(Registration("test@example.org", "example-only", "Тест", "v1")) }
      assertTrue(server.takeRequest().body.readUtf8().contains("\"consent\":true"))
    }
  }

  @Test fun localIntegration() {
    val base = System.getenv("LIGA_TEST_API")
    org.junit.Assume.assumeTrue(!base.isNullOrEmpty())
    val api = Network.create(requireNotNull(base), Access())
    runBlocking {
      val filters = api.options()
      val first = api.page(null, filters.sports, emptyList(), emptyList(), null)
      first.items.firstOrNull()?.let { api.scoreboard(it.eventId, null) }
      first.nextCursor?.let { cursor ->
        val next = api.page(null, filters.sports, emptyList(), emptyList(), cursor)
        assertTrue(next.items.none { row -> first.items.any { it.id == row.id } })
      }
    }
  }
}
