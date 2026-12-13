package ru.ligalive.android

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.ui.*

class AccountTest {
  private val account = Account(true, "v2")
  private val profile = Profile("Иван", "test@example.org")

  @Test fun accountOperationsKeepVersionAndPasswordAndTrimOnlyPublicFields() = runBlocking {
    val calls = mutableListOf<String>()
    val repository = object : AccountRepository {
      override suspend fun restore(): Account? = null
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
      override suspend fun profile() = this@AccountTest.profile
    }
    assertEquals(Stage.Login, RestoreAccount(repository)().toAppState().stage)
    Register(repository)(" test@example.org ", " example ", " Иван ")
    val consent = Login(repository)(" test@example.org ", " example ").toAppState()
    assertTrue(consent.toAuthUiState().consent)
    val home = AcceptConsent(repository)(consent.consent).toAppState()
    assertEquals(Stage.Home, home.stage)
    assertEquals(profile, home.copy(profile = LoadProfile(repository)()).toProfileUiState().profile)
    Logout(repository)()
    assertEquals(listOf("register", "login", "accept", "logout"), calls)
  }

  @Test fun expiredSessionClearsProfileAndDistinguishesFailedLogin() {
    val login = State(stage = Stage.Login).failed(Failure.Unauthorized)
    val expired = State(stage = Stage.Home, profile = profile).failed(Failure.Unauthorized)
    assertNull(expired.profile)
    assertEquals(Stage.Login, expired.stage)
    assertEquals("Сессия истекла. Войдите снова", expired.error)
    assertEquals("Проверьте почту и пароль", login.error)
  }

  @Test fun offlineDuringRestoreAndProfileLoadHaveDifferentRoutes() {
    assertEquals(Stage.Offline, State().failed(Failure.Offline).stage)
    val home = State(stage = Stage.Home, profile = profile).failed(Failure.Offline)
    assertEquals(Stage.Home, home.stage)
    assertEquals(profile, home.toProfileUiState().profile)
    assertEquals("Нет связи с сервером", home.error)
  }
}
