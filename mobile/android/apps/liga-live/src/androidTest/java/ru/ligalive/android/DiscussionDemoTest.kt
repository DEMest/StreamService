package ru.ligalive.android

import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.account.LoadProfile
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.ui.DiscussionState

class DiscussionDemoTest {
  @Test fun reopeningChatDoesNotReusePreviousProfile() {
    assumeTrue(BuildConfig.APPLICATION_ID == "ru.ligalive.android.demo.ci")
    val access = Access()
    val api = Network.create(BuildConfig.API, access)
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val session = SessionManager(api, Vault(context), access)
    val accounts = DefaultAccountRepository(api, session)
    var name: String? = "Анна"
    val profiles = LoadProfile(object : AccountRepository by accounts {
      override suspend fun profile() = name?.let { Profile(it, "viewer@example.org") } ?: accounts.profile()
    })
    runBlocking {
      val event = api.event("android-player-demo")
      val room = requireNotNull(chatFor(event.id, Video(requireNotNull(event.venues.first().hlsUrl))))
      val state = DiscussionState(DiscussionRepository(api, session), room, profiles)
      state.draft = "Черновик"
      for (expected in listOf("Анна", null, "Иван")) {
        name = expected
        val observer = launch { state.observe() }
        try {
          withTimeout(15000) {
            while (!state.ready || (state.author == null && !state.profileFailed)) delay(50)
          }
          assertEquals(expected, state.author)
          assertEquals(expected != null, state.canSend)
        } finally {
          observer.cancelAndJoin()
        }
      }
    }
  }

  @Test fun tournamentChatCrossesMatBoundaries() {
    assumeTrue(BuildConfig.APPLICATION_ID == "ru.ligalive.android.demo.ci")
    val mode = InstrumentationRegistry.getArguments().getString("playerMode")
    assumeTrue(mode == "single" || mode == "composite")
    runBlocking {
      val api = Network.create(BuildConfig.API, Access())
      val event = api.event("android-player-demo")
      fun connection(number: Int): RoomConnection {
        val mat = event.venues.single { it.number == number }
        return RoomConnection(requireNotNull(chatFor(event.id, Video(requireNotNull(mat.hlsUrl), mat.quad))))
      }
      val marker = UUID.randomUUID().toString()
      val viewer = connection(1)
      val sender = connection(2)
      withTimeout(20000) {
        val joined = CompletableDeferred<Unit>()
        val incoming = async {
          viewer.updates().onEach { if (it is RoomUpdate.History) joined.complete(Unit) }
            .filterIsInstance<RoomUpdate.Incoming>().first { it.row.text == marker }
        }
        joined.await()
        val echo = sender.updates().onEach {
          if (it is RoomUpdate.History) assertTrue(sender.send("Ковёр 2", marker))
        }.filterIsInstance<RoomUpdate.Incoming>().first { it.row.text == marker }
        assertEquals(echo.row, incoming.await().row)
        val history = connection(3).updates().filterIsInstance<RoomUpdate.History>().first()
        assertEquals(1, history.rows.count { it.id == echo.row.id })
      }
    }
  }
}
