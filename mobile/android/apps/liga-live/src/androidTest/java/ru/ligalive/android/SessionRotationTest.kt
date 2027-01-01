package ru.ligalive.android

import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.data.dto.SessionDto

class SessionRotationTest {
  @Test fun unauthorizedRequestCannotRetryAfterAnotherLogin() {
    assumeTrue(BuildConfig.APPLICATION_ID in setOf("ru.ligalive.android.demo.ci", "ru.ligalive.android.release.demo.ci"))
    val access = Access().apply { token = "first" }
    val vault = Vault(InstrumentationRegistry.getInstrumentation().targetContext)
    val sessions = SessionManager(Network.create(BuildConfig.API, access), vault, access)
    runBlocking {
      var calls = 0
      try {
        sessions.authorized {
          calls++
          if (calls == 1) {
            sessions.save(SessionDto(accessToken = "second", refreshToken = "next"))
            throw retrofit2.HttpException(retrofit2.Response.error<Unit>(401, "".toResponseBody()))
          }
        }
        fail("Запрос предыдущего зрителя повторён")
      } catch (_: CancellationException) {
        assertEquals(1, calls)
        assertEquals("second", access.token)
      } finally {
        vault.clear()
      }
    }
  }

  @Test fun lostResponseReusesRequestIdAcrossRestartOnlyUntilSaved() {
    assumeTrue(BuildConfig.APPLICATION_ID in setOf("ru.ligalive.android.demo.ci", "ru.ligalive.android.release.demo.ci"))
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val requests = mutableListOf<String>()
    val api = object : Api by Network.create(BuildConfig.API, Access()) {
      override suspend fun refresh(body: Map<String, String>, requestId: String): SessionDto {
        requests.add(requestId)
        if (requests.size == 1) throw IOException("Ответ потерян")
        return SessionDto(accessToken = "access", refreshToken = "next")
      }
    }
    fun restart() = SessionManager(api, Vault(context), Access())
    runBlocking {
      val vault = Vault(context)
      try {
        vault.save("initial")
        try {
          restart().restore()
          fail("Ожидался обрыв сети")
        } catch (_: IOException) { }
        assertTrue(restart().restore())
        assertTrue(restart().restore())
        assertTrue(requests.first().matches(Regex("[A-Za-z0-9_-]{43}")))
        assertEquals(requests[0], requests[1])
        assertNotEquals(requests[1], requests[2])
      } finally {
        vault.clear()
      }
    }
  }
}
