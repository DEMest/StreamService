package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.feed.*
import javax.inject.Inject

@HiltViewModel
class LigaViewModel @Inject constructor(
  private val restoreAccount: RestoreAccount,
  private val login: Login,
  private val register: Register,
  private val acceptConsent: AcceptConsent,
  private val signOut: Logout,
  private val loadProfile: LoadProfile,
  private val toggleBoutLike: ToggleBoutLike,
  private val observeScores: ObserveScores,
  private val loadFeed: LoadFeed
) : ViewModel() {
  private val state = MutableStateFlow(State())
  val ui = state.asStateFlow()
  private var paging: Job? = null
  private var profileJob: Job? = null
  private var auth: Job? = null

  init { restore() }

  fun dismiss() = state.update { it.copy(failure = null, sent = false) }

  private fun runTask(block: suspend () -> Unit) = viewModelScope.launch {
    state.update { it.copy(busy = true, failure = null, sent = false) }
    try {
      block()
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      val failure = (e as? RepositoryException)?.failure ?: Failure.Unknown
      state.update { it.failed(failure) }
    } finally {
      if (isActive) state.update { it.copy(busy = false) }
    }
  }

  private fun route(account: Account?) {
    state.value = account.toAppState()
  }

  fun restore() {
    auth = runTask {
      state.value = State(busy = true)
      route(restoreAccount())
    }
  }

  fun enter(email: String, password: String, name: String?) {
    auth = runTask {
      if (name == null) route(login(email, password))
      else {
        register(email, password, name)
        state.value = State(stage = Stage.Login, sent = true)
      }
    }
  }

  fun accept() { auth = runTask { route(acceptConsent(state.value.consent)) } }

  fun logout() {
    paging?.cancel()
    auth?.cancel()
    profileJob?.cancel()
    auth = runTask {
      signOut()
      route(null)
    }
  }

  fun search(query: String) {
    feed(state.value.filters.copy(query = query))
  }

  fun applyFilter(filter: FeedFilter, selected: Set<String>) {
    feed(filter.applyTo(state.value.filters, selected))
  }

  fun feed(filters: Filters = state.value.filters, more: Boolean = false) {
    val cursor = if (more) state.value.cursor ?: return else null
    paging?.cancel()
    state.update { if (filters == it.filters) it else it.copy(filters = filters, bouts = emptyList(), cursor = null) }
    paging = runTask {
      loadFeed(filters, cursor).collect { update ->
        state.update { it.withPage(update, more) }
      }
    }
  }

  fun profile() {
    profileJob = runTask {
      val profile = loadProfile()
      state.update { it.copy(profile = profile) }
    }
  }

  // Текущая схватка ковра может не подходить под фильтры ленты.
  fun openLive(bout: Bout) {
    state.update { it.copy(currentLive = bout) }
  }

  fun like(bout: Bout) {
    runTask {
      val result = toggleBoutLike(bout)
      state.update { it.withLike(bout.id, result) }
    }
  }

  suspend fun observe(event: String) {
    observeScores(event).collect { update -> state.update { it.withScore(update) } }
  }
}
