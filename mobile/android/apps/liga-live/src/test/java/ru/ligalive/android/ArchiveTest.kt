package ru.ligalive.android

import androidx.media3.common.PlaybackException
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.Access
import ru.ligalive.android.data.Network
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.json
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.VideoFailure
import ru.ligalive.android.ui.detail.*
import ru.ligalive.android.ui.videoFailure
import ru.ligalive.android.ui.retryDelay
import ru.ligalive.android.ui.seekTarget

class ArchiveTest {
  private val dto = json.decodeFromString<BoutDto>("""
    {"id":"a","eventId":"e","title":"Кубок","sport":"Самбо","status":"finished",
    "startedAt":"2026-12-01T10:00:00Z","endedAt":"2026-12-01T10:04:00Z",
    "redScore":5,"blueScore":2,"winner":"blue","revision":1,"liked":false,"likeCount":0,
    "venueNumber":2,"blueAthlete":{"firstName":"Иван","lastName":"Козлов"},
    "recording":{"hlsUrl":"/archive"}}
  """)
  private val bout = dto.toDomain()

  @Test fun resultUsesDeclaredWinnerAndActualTimes() {
    assertEquals("Козлов", bout.winnerName())
    assertEquals("04:00", bout.archive?.durationMs?.clock())
    assertNull(dto.copy(winner = null).toDomain().winnerName())
    assertNull(dto.copy(winner = "other").toDomain().winnerName())
    assertNull(dto.copy(endedAt = dto.startedAt).toDomain().archive?.durationMs)
    assertNull(dto.copy(status = "live").toDomain().archive)
  }

  @Test fun highlightsKeepServerOrderAndUseRelativeOffsets() {
    val first = HighlightDto(2, "2026-12-01T17:03:10.123+07:00", "2026-12-01T10:03:25Z")
    val second = first.copy(points = 1, startsAt = dto.startedAt!!)
    val data = HighlightsDto(true, listOf(first, second, first.copy(startsAt = "invalid"),
      first.copy(startsAt = "2026-12-01T09:59:59Z"), first.copy(endsAt = first.startsAt)))
    assertEquals(listOf(Highlight(2, 190123L), Highlight(1, 0L)), data.toDomain(bout.archive))
    assertTrue(data.copy(recordingAvailable = false).toDomain(bout.archive).isEmpty())
    assertEquals(6, data.copy(highlights = List(7) { first }).toDomain(bout.archive).size)
  }

  @Test fun archiveAndCurrentMatUseScopedEndpoints() {
    MockWebServer().use { server ->
      server.enqueue(MockResponse().setBody("""{"recordingAvailable":true,"highlights":[]}"""))
      server.enqueue(MockResponse().setBody("""{"items":[{"id":"live","venueNumber":2,"status":"live",
        "redScore":3,"blueScore":1,"revision":0,"liked":true,"likeCount":2,"hlsUrl":"/live"}]}"""))
      val api = Network.create(server.url("/").toString(), Access())
      runBlocking {
        assertTrue(api.highlights("e", "a").toDomain(bout.archive).isEmpty())
        val current = api.matBouts("e", 2).items.single().toDomain(bout)
        assertEquals("e", current.eventId)
        assertEquals(Video("/live"), current.video)
        assertNull(current.recording)
        assertEquals(Like(true, 2), current.like)
      }
      assertEquals("/v1/public/events/e/bouts/a/highlights", server.takeRequest().path)
      assertEquals("/v1/public/events/e/bouts?limit=1&venueNumber=2", server.takeRequest().path)
    }
  }

  @Test fun retriesOnlyPlayingMediaWithCappedDelay() {
    val network = videoFailure(PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW)
    assertEquals(1000L, retryDelay(true, network, 0))
    assertEquals(16000L, retryDelay(true, network, 9))
    assertNull(retryDelay(false, network, 1))
    assertNull(retryDelay(true, VideoFailure.Unavailable, 1))
  }

  @Test fun doubleTapSeeksInsideArchiveAndReservesCenterForPause() {
    assertEquals(0L, seekTarget(3000, 32000, .1f))
    assertEquals(17000L, seekTarget(7000, 32000, .9f))
    assertEquals(32000L, seekTarget(30000, 32000, .8f))
    assertNull(seekTarget(3000, 32000, .5f))
    assertNull(seekTarget(3000, -1, .9f))
  }

  @Test fun distinguishesNetworkFromUnavailableMedia() {
    assertEquals(VideoFailure.Network, videoFailure(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT))
    assertEquals(VideoFailure.Unavailable, videoFailure(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS))
  }

  @Test fun onlyWebLinksOpenExternally() {
    assertTrue(isPartnerUrl("https://example.org/partner"))
    assertFalse(isPartnerUrl("file:///data/example"))
    assertFalse(isPartnerUrl("javascript:alert(1)"))
  }
}
