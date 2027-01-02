package ru.ligalive.android.data

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.dto.SessionDto

class SessionTokensTest {
  @Test fun validatesBothTokensBeforeSaving() {
    val session = SessionDto(accessToken = "access", refreshToken = "refresh")
    assertEquals("access", session.validateTokens())
    for (invalid in listOf(null, "", " ")) {
      assertThrows(IllegalArgumentException::class.java) { session.copy(accessToken = invalid).validateTokens() }
      assertThrows(IllegalArgumentException::class.java) { session.copy(refreshToken = invalid).validateTokens() }
    }
    assertEquals("access", session.copy(refreshToken = null).validateTokens(contextChange = true))
  }

  @Test fun truncatedSessionIsRejectedBeforeDecryption() {
    for (size in 0..28) assertFalse(validEnvelope(ByteArray(size)))
    assertTrue(validEnvelope(ByteArray(29)))
  }
}
