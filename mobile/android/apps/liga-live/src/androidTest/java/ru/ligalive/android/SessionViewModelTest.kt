package ru.ligalive.android

import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.emptyFlow
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.domain.repository.FeedRepository
import ru.ligalive.android.ui.*

class SessionViewModelTest {
  private val instrumentation get() = InstrumentationRegistry.getInstrumentation()

  private fun authModel(account: AccountRepository): AuthViewModel {
    val access = Access()
    val api = Network.create(BuildConfig.API, access)
    val sessions = SessionManager(api, Vault(instrumentation.targetContext), access)
    return AuthViewModel(RestoreAccount(account), Login(account), Register(account), AcceptConsent(account),
      Logout(account), AccessRepository(api, sessions, DefaultAccountRepository(api, sessions)))
  }

  private fun accountStub(profileResponse: CompletableDeferred<Profile>) = object : AccountRepository {
    override suspend fun restore(): Account? = null
    override suspend fun verify(challenge: ru.ligalive.android.domain.model.EmailChallenge, code: String, trust: Boolean): Account = error("Unexpected verification")
    override suspend fun login(email: String, password: String) = Account(true, "v2")
    override suspend fun accept(version: String) = Account(false, version)
    override suspend fun register(email: String, password: String, name: String) = error("unused")
    override suspend fun logout() = Unit
    override suspend fun rename(name: String): Profile = error("unused")
    override suspend fun avatar(): ByteArray = error("unused")
    override suspend fun setAvatar(jpeg: ByteArray?) = error("unused")
    override suspend fun profile() = profileResponse.await()
  }

  @Test fun offlineRestoreRetriesUntilConnectedAndStopsAtHome() {
    var attempts = 0
    val account = object : AccountRepository by accountStub(CompletableDeferred()) {
      override suspend fun restore(): Account {
        if (++attempts < 3) throw ru.ligalive.android.domain.RepositoryException(
          ru.ligalive.android.domain.Failure.Offline, java.io.IOException())
        return Account(false, "v2")
      }
    }
    instrumentation.runOnMainSync {
      val auth = authModel(account)
      assertEquals(Stage.Offline, auth.ui.value.stage)
      auth.retryOffline()
      assertEquals(Stage.Offline, auth.ui.value.stage)
      assertFalse(auth.ui.value.busy)
      auth.retryOffline()
      assertEquals(Stage.Home, auth.ui.value.stage)
      auth.retryOffline()
      assertEquals(3, attempts)
    }
  }

  @Test fun logoutClearsSavedSelectionAndCancelsPendingRequests() {
    val profileResponse = CompletableDeferred<Profile>()
    val feedResponse = CompletableDeferred<Page<Bout>>()
    val account = accountStub(profileResponse)
    val repository = object : FeedRepository {
      override suspend fun page(filters: Filters, cursor: String?) = FeedPage(feedResponse.await())
      override suspend fun options() = Options()
      override suspend fun like(bout: Bout) = Like(true, 1)
      override fun scores(eventId: String) = emptyFlow<BoutUpdate>()
    }
    val bout = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Live,
      score = Score(0, 0), revision = 1, like = Like(false, 0))
    lateinit var auth: AuthViewModel
    lateinit var feed: FeedViewModel
    lateinit var profile: ProfileViewModel
    instrumentation.runOnMainSync {
      auth = authModel(account)
      feed = FeedViewModel(ToggleBoutLike(repository), ObserveScores(repository), LoadFeed(repository))
      profile = ProfileViewModel(account)
      assertEquals(Stage.Login, auth.ui.value.stage)
      auth.enter("test@example.org", "example-only", null)
      assertEquals("v2", auth.ui.value.consentVersion)
      auth.accept()
      assertEquals(Stage.Home, auth.ui.value.stage)
      feed.search("Иван")
      feed.openLive(bout)
      feed.like(bout)
      assertEquals(Like(true, 1), feed.ui.value.currentLive?.like)
      profile.refresh()
      assertTrue(feed.ui.value.busy)
      assertTrue(profile.ui.value.busy)
      feed.clear()
      profile.clear()
      auth.logout()
    }
    profileResponse.complete(Profile("Иван", "test@example.org"))
    feedResponse.complete(Page(listOf(bout), "next"))
    instrumentation.waitForIdleSync()
    assertEquals(Stage.Login, auth.ui.value.stage)
    assertEquals(FeedUiState(), feed.ui.value)
    assertEquals(ProfileUiState(), profile.ui.value)
  }
}
