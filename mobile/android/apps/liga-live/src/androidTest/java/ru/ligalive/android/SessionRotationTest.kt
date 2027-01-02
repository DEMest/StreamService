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
  @Test fun expiredConfirmationPreservesSessionAndTrustIsScopedToEmail() {
    assumeTrue(BuildConfig.APPLICATION_ID in setOf("ru.ligalive.android.demo.ci", "ru.ligalive.android.release.demo.ci"))
    val access = Access()
    val vault = Vault(InstrumentationRegistry.getInstrumentation().targetContext)
    val api = object : Api by Network.create(BuildConfig.API, access) {
      override suspend fun refresh(body: Map<String, String>, requestId: String): SessionDto {
        val error = """{"code":"SESSION_CONFIRM_REQUIRED"}""".toResponseBody()
        throw retrofit2.HttpException(retrofit2.Response.error<Unit>(403, error))
      }

      override suspend fun resume(body: Map<String, String>) {
        assertEquals("pending", body["refreshToken"])
        assertEquals("challenge", body["challengeId"])
      }
    }
    val sessions = SessionManager(api, vault, access)
    val repository = AccessRepository(api, sessions, DefaultAccountRepository(api, sessions))
    runBlocking {
      val email = "test@example.org"
      try {
        vault.save("pending")
        vault.trust(email, "device")
        val error = runCatching { sessions.restore() }.exceptionOrNull()
        assertEquals(ru.ligalive.android.domain.Failure.Confirmation,
          (error as ru.ligalive.android.domain.RepositoryException).failure)
        assertTrue(sessions.confirmation.value)
        assertEquals("pending", vault.read()?.token)
        repository.resume("challenge", "123456")
        assertFalse(sessions.confirmation.value)
        vault.clear()
        assertNull(vault.trusted("other@example.org"))
        assertEquals("device", vault.trusted(" Test@example.org "))
      } finally {
        vault.clear()
        vault.forget(email)
      }
      assertNull(vault.trusted(email))
    }
  }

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
