package ru.ligalive.android

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.ui.*

class AccountTest {
  private val account = Account(true, "v2")
  private val profile = Profile("Иван", "test@example.org")

  @Test fun profileNameRequiresVisibleTextAndRespectsServerLimit() {
    assertFalse(validProfileName("   "))
    assertTrue(validProfileName(" А "))
    assertTrue(validProfileName("я".repeat(80)))
    assertFalse(validProfileName("я".repeat(81)))
  }

  @Test fun accountOperationsKeepVersionAndPasswordAndTrimOnlyPublicFields() = runBlocking {
    val calls = mutableListOf<String>()
    val repository = object : AccountRepository {
      override suspend fun restore(): Account? = null
      override suspend fun verify(challenge: ru.ligalive.android.domain.model.EmailChallenge, code: String, trust: Boolean): Account = error("Unexpected verification")
      override suspend fun login(email: String, password: String): Account {
        assertEquals(profile.email, email)
        assertEquals(" example ", password)
        calls += "login"
        return account
      }
      override suspend fun register(email: String, password: String, name: String) {
        assertEquals(profile.email, email)
        assertEquals(" example ", password)
        assertEquals(profile.displayName, name)
        calls += "register"
      }
      override suspend fun accept(version: String): Account {
        assertEquals("v2", version)
        calls += "accept"
        return account.copy(needsConsent = false)
      }
      override suspend fun logout() { calls += "logout" }
      override suspend fun rename(name: String): Profile = error("unused")
      override suspend fun avatar(): ByteArray = error("unused")
      override suspend fun setAvatar(jpeg: ByteArray?) = error("unused")
      override suspend fun profile() = this@AccountTest.profile
    }
    assertEquals(Stage.Login, RestoreAccount(repository)().toAuthState().stage)
    Register(repository)(" test@example.org ", " example ", " Иван ")
    val consent = Login(repository)(" test@example.org ", " example ").toAuthState()
    assertTrue(consent.consent)
    val home = AcceptConsent(repository)(consent.consentVersion).toAuthState()
    assertEquals(Stage.Home, home.stage)
    assertEquals(profile, LoadProfile(repository)())
    Logout(repository)()
    assertEquals(listOf("register", "login", "accept", "logout"), calls)
  }

  @Test fun networkFailuresAreTypedAndCancellationIsRethrown() {
    var failure: UiFailure? = null
    runBlocking {
      runUiTask({ failure = it }) {
        throw RepositoryException(Failure.Offline, java.io.IOException())
      }
    }
    assertEquals(UiFailure.Offline, failure)
    assertThrows(CancellationException::class.java) {
      runBlocking { runUiTask({ fail("Cancellation must not be shown as an error") }) { throw CancellationException() } }
    }
  }

  @Test fun expiredSessionAndInvalidLoginHaveDifferentMessages() {
    val login = AuthUiState(stage = Stage.Login).failed(UiFailure.SessionExpired)
    val expired = AuthUiState(stage = Stage.Home).failed(UiFailure.SessionExpired)
    assertEquals(Stage.Login, expired.stage)
    assertEquals(UiFailure.SessionExpired, expired.failure)
    assertEquals(UiFailure.InvalidLogin, login.failure)
  }

  @Test fun offlineDuringRestoreAndLoginHaveDifferentRoutes() {
    assertEquals(Stage.Offline, AuthUiState().failed(UiFailure.Offline).stage)
    val login = AuthUiState(stage = Stage.Login, busy = true).failed(UiFailure.Offline)
    assertEquals(Stage.Login, login.stage)
    assertFalse(login.busy)
    assertEquals(UiFailure.Offline, login.failure)
  }
}
