package ru.ligalive.android

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*

class ContractTest {
  private val card = """{"id":"b","eventId":"e","title":"Кубок","sport":"Самбо","status":"live",
    "redScore":1,"blueScore":2,"revision":3,"liked":false,"likeCount":4,
    "hlsUrl":"/api/live.m3u8?key=test","quad":2,"recentActions":[]}"""

  @Test fun sessionRequestsStayOnApiAndDoNotSendPreviousAccessToken() {
    MockWebServer().use { server ->
      val api = Network.create(server.url("/").toString(), Access().apply { token = "previous" })
      server.enqueue(MockResponse().setResponseCode(302).setHeader("Location", "/other"))
      server.enqueue(MockResponse().setBody("{}"))
      val error = assertThrows(retrofit2.HttpException::class.java) {
        runBlocking { api.refresh(mapOf("refreshToken" to "test"), "a".repeat(43)) }
      }
      assertEquals(302, error.code())
      assertEquals(1, server.requestCount)
      assertNull(server.takeRequest().getHeader("Authorization"))
      runBlocking { api.me() }
      assertEquals("Bearer previous", server.takeRequest().getHeader("Authorization"))
    }
  }

  @Test fun recoveryAndRecheckDoNotCarryPreviousAccountAuthorization() {
    MockWebServer().use { server ->
      val api = Network.create(server.url("/").toString(), Access().apply { token = "previous" })
      server.enqueue(MockResponse().setBody("""{"grant":"permit"}"""))
      server.enqueue(MockResponse().setBody("""{"challengeId":"attempt","maskedEmail":"a***@example.org"}"""))
      server.enqueue(MockResponse().setResponseCode(204))
      server.enqueue(MockResponse().setBody("""{"devices":[]}"""))
      runBlocking {
        assertEquals("permit", api.recover(mapOf("email" to "a@example.org")).grant)
        val refresh = mapOf("refreshToken" to "pending")
        val challenge = api.recheck(refresh)
        api.resume(refresh + ("challengeId" to requireNotNull(challenge.challengeId)))
        assertTrue(api.devices().devices.isEmpty())
      }
      for (path in listOf("recovery/start", "devices/recheck", "devices/resume")) {
        val request = server.takeRequest()
        assertEquals("/v1/auth/$path", request.path)
        assertNull(request.getHeader("Authorization"))
      }
      assertEquals("Bearer previous", server.takeRequest().getHeader("Authorization"))
    }
  }

  @Test fun profileChangesBindTheChallengeToTheCurrentAccount() {
    MockWebServer().use { server ->
      val api = Network.create(server.url("/").toString(), Access().apply { token = "current" })
      repeat(2) {
        server.enqueue(MockResponse().setResponseCode(202).setBody(
          """{"challengeId":"attempt","maskedEmail":"a***@example.org"}"""))
      }
      server.enqueue(MockResponse().setBody("""{"recoveryCodes":["first","second"]}"""))
      server.enqueue(MockResponse().setBody("""{"grant":"permit"}"""))
      runBlocking {
        val pending = api.beginChange(mapOf("password" to "sample", "purpose" to "backup"))
        val id = requireNotNull(pending.challengeId)
        api.resendChange(mapOf("challengeId" to id, "purpose" to "backup"))
        val input = mapOf("challengeId" to id, "code" to "001234")
        assertEquals(listOf("first", "second"), api.rotateCodes(input).recoveryCodes)
        assertEquals("permit", api.changeEmail(input).grant)
      }
      for (action in listOf("begin", "resend", "codes", "change")) {
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/v1/auth/recovery/$action", request.path)
        assertEquals("Bearer current", request.getHeader("Authorization"))
        val body = json.decodeFromString<Map<String, String>>(request.body.readUtf8())
        if (action != "begin") assertFalse("password" in body)
        if (action == "codes" || action == "change") assertEquals("001234", body["code"])
      }
    }
  }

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
      assertEquals(Video("/api/live.m3u8?key=test", 2), page.toDomain().items.single().video)
    }
  }

  @Test fun ignoresStaleScoresAndNeverPlaysNextBoutForArchive() {
    val live = json.decodeFromString<BoutDto>(card).toDomain()
    assertSame(live, live.update(BoutUpdate("b", 2, Score(0, 0), BoutStatus.Waiting)))
    val finished = live.update(BoutUpdate("b", 4, Score(4, 2), BoutStatus.Finished))
    assertEquals(Score(4, 2), finished.score)
    assertNull(finished.video)
    val recording = Video("https://cdn.example.org/vod.m3u8")
    assertEquals(recording, finished.copy(recording = recording).video)
    assertNull(live.copy(status = BoutStatus.Waiting).video)
  }

  @Test fun selectsSourceFromStatusWithoutMixingQuads() {
    val dto = json.decodeFromString<BoutDto>(card).copy(recording = VideoDto("/vod", 4))
    val bout = dto.toDomain()
    assertEquals(Video("/api/live.m3u8?key=test", 2), bout.live)
    assertSame(bout.live, bout.video)
    val finished = bout.update(ScoreDto("b", 4, 3, 2, "finished").toDomain())
    assertEquals(Video("/vod", 4), finished.recording)
    assertSame(finished.recording, finished.video)
    assertNull(dto.copy(hlsUrl = null).toDomain().video)
  }

  @Test fun unknownStatusHidesVideoInFeedAndScoreUpdates() {
    val dto = json.decodeFromString<BoutDto>(card)
    val unknown = dto.copy(status = "future").toDomain()
    assertEquals(BoutStatus.Waiting, unknown.status)
    assertNull(unknown.video)
    val updated = dto.toDomain().update(ScoreDto("b", 4, 0, 0, "future").toDomain())
    assertEquals(BoutStatus.Waiting, updated.status)
    assertNull(updated.video)
  }

  @Test fun mapsNestedScoreAndLikeWithoutChangingTheWireFormat() {
    val bout = json.decodeFromString<BoutDto>(card).toDomain()
    assertEquals(Score(1, 2), bout.score)
    assertEquals(Like(false, 4), bout.like)
    val result = json.decodeFromString<LikeDto>("""{"liked":true,"likeCount":5}""").toDomain()
    val liked = bout.copy(like = result)
    assertEquals(Like(true, 5), liked.like)
    assertSame(bout.score, liked.score)
  }

  @Test fun emailChallengeKeepsClientBindingUntilVerification() {
    MockWebServer().use { server ->
      server.enqueue(MockResponse().setResponseCode(202).setBody(
        """{"challengeId":"attempt","clientKey":"binding","maskedEmail":"a***@example.org","canTrust":true}"""))
      server.enqueue(MockResponse().setBody(
        """{"account":{"id":"viewer","needsConsent":false,"needsContextSelection":false,"consentVersion":"v1"},"recoveryCodes":["sample"]}"""))
      val api = Network.create(server.url("/").toString(), Access())
      runBlocking {
        val pending = api.login(mapOf("login" to "a@example.org", "password" to "example-only"))
        assertNull(pending.accessToken)
        assertEquals("/v1/auth/sign-in/start", server.takeRequest().path)
        val session = api.verify(LoginCode(requireNotNull(pending.challengeId),
          requireNotNull(pending.clientKey), "001234", pending.canTrust))
        val request = server.takeRequest()
        assertEquals("/v1/auth/sign-in/verify", request.path)
        assertEquals("app", request.getHeader("X-Client"))
        val body = json.decodeFromString<LoginCode>(request.body.readUtf8())
        assertEquals("binding", body.clientKey)
        assertTrue(body.trust)
        assertEquals(listOf("sample"), session.recoveryCodes)
      }
    }
  }

  @Test fun secretaryLabelsAndArenaStageSurviveMapping() {
    val row = json.decodeFromString<BoutDto>(card).copy(redLabel = "Орлов", blueLabel = "Белов",
      blueAthlete = AthleteDto("Иван", "Петров"), stage = "Финал")
    val bout = row.toDomain()
    assertEquals("Орлов", bout.redAthlete?.lastName)
    assertEquals("Петров", bout.blueAthlete?.lastName)
    assertEquals("Финал", bout.stage)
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
      val catalog = api.catalog(emptyMap(), null)
      catalog.items.firstOrNull()?.let { card ->
        val event = api.tournament(card.id).toDomain()
        assertEquals(card.id, event.id)
        if (event.local) {
          api.section(event.id, "schedule", null, null)
          api.section(event.id, "recordings", null, null).items.forEach { row ->
            val replay = row.copy(eventId = event.id, title = event.title, sport = event.sport).toDomain()
            assertNotNull(replay.recording)
            assertEquals(replay.recording, replay.video)
          }
        }
      }
      val filters = api.options()
      val first = api.page(null, filters.sports, emptyList(), emptyList(), null).toDomain()
      first.items.firstOrNull()?.let {
        api.scoreboard(it.eventId, null)
        val snapshot = api.currentScores(it.eventId, null)
        api.currentScores(it.eventId, snapshot.serverTime)
      }
      first.items.firstOrNull { it.status == BoutStatus.Finished }?.let { archive ->
        api.highlights(archive.eventId, archive.id).toDomain(archive.archive)
        val number = requireNotNull(archive.venueNumber)
        val mat = api.matBouts(archive.eventId, number).items.map { it.toDomain(archive) }
        assertTrue(mat.all { it.venueNumber == number && it.eventId == archive.eventId })
      }
      first.nextCursor?.let { cursor ->
        val next = api.page(null, filters.sports, emptyList(), emptyList(), cursor)
        assertTrue(next.items.none { row -> first.items.any { it.id == row.id } })
      }
    }
  }
}
