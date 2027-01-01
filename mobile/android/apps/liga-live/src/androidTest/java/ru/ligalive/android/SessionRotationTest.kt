package ru.ligalive.android

import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.data.dto.SessionDto

class SessionRotationTest {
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
