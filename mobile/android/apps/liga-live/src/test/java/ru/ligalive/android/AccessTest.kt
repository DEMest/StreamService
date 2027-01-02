package ru.ligalive.android

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.ProfileAccess
import ru.ligalive.android.data.profileAccess
import ru.ligalive.android.data.dto.AccountDto
import ru.ligalive.android.data.dto.SessionDto
import ru.ligalive.android.ui.*

class AccessTest {
  @Test fun profileChangesRequirePersonalAccountAndEmailProtection() {
    val viewer = AccountDto(false, "v1", false, "viewer")
    val session = SessionDto(account = viewer, emailLoginRequired = true)
    assertEquals(ProfileAccess.Protected, session.profileAccess())
    assertEquals(ProfileAccess.PasswordOnly, session.copy(emailLoginRequired = false).profileAccess())
    assertEquals(ProfileAccess.Technical, session.copy(account = viewer.copy(technical = true)).profileAccess())
    assertEquals(ProfileAccess.Technical, session.copy(account = viewer.copy(needsConsent = true)).profileAccess())
  }

  @Test fun mailLinksAreBoundToSiteActionAndExactToken() {
    val site = "https://example.org"
    val token = "a".repeat(41) + "-_"
    val reset = "$site/profile#resetPassword=$token"
    val verify = "$site/profile#verifyEmail=$token"
    assertEquals(token, mailToken(" $reset ", true, "$site/"))
    assertEquals(token, mailToken(verify, false, site))
    assertNull(mailToken(verify, true, site))
    assertNull(mailToken(reset, false, site))
    for (bad in listOf(reset.replace(site, "$site.invalid"), reset.replace("https", "http"),
      reset.dropLast(1), reset + "x", reset + "&extra=1", reset.replace("#", "?"))) {
      assertNull(mailToken(bad, true, site))
    }
  }

  @Test fun onlyExplicitConfirmationStartsRecheck() {
    val state = AuthUiState(stage = Stage.Splash)
    assertEquals(AccessStep.Recheck, state.failed(UiFailure.Confirmation).step)
    assertEquals(Stage.Offline, state.failed(UiFailure.Offline).stage)
    assertNotEquals(AccessStep.Recheck, state.failed(UiFailure.Forbidden).step)
    val reset = AuthUiState(stage = Stage.Login, step = AccessStep.Reset, busy = true)
    assertEquals(UiFailure.InvalidLink, reset.failed(UiFailure.InvalidInput).failure)
    assertEquals(AccessStep.Reset, reset.failed(UiFailure.RateLimited).step)
  }
}
