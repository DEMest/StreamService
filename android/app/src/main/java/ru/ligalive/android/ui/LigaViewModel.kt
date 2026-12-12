package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.feed.*
import javax.inject.Inject

@HiltViewModel
class LigaViewModel @Inject constructor(
  private val accounts: AccountRepository,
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

  fun dismiss() = state.update { it.copy(error = null, sent = false) }

  private fun runTask(block: suspend () -> Unit) = viewModelScope.launch {
    state.update { it.copy(busy = true, error = null, sent = false) }
    try {
      block()
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      val failure = (e as? RepositoryException)?.failure
      val message = when {
        failure == Failure.Unauthorized && state.value.stage == Stage.Login -> "Проверьте почту и пароль"
        failure == Failure.Unauthorized -> "Сессия истекла. Войдите снова"
        failure == Failure.Forbidden -> "Проверьте подтверждение почты и согласие с документами"
        failure == Failure.Conflict -> "Данные изменились. Обновите приложение и повторите попытку"
        failure == Failure.InvalidInput -> "Проверьте введённые данные"
        failure == Failure.Unavailable -> "Сервис временно недоступен"
        failure == Failure.Offline -> "Нет связи с сервером"
        else -> "Не удалось загрузить данные. Попробуйте ещё раз"
      }
      state.update {
        when {
          failure == Failure.Unauthorized -> State(stage = Stage.Login, error = message)
          it.stage == Stage.Splash -> State(stage = Stage.Offline, error = message)
          else -> it.copy(error = message)
        }
      }
    } finally {
      if (isActive) state.update { it.copy(busy = false) }
    }
  }

  private fun route(account: Account?) {
    state.value = when {
      account == null -> State(stage = Stage.Login)
      account.needsConsent -> State(stage = Stage.Consent, consent = account.consentVersion)
      else -> State(stage = Stage.Home)
    }
  }

  fun restore() {
    auth = runTask {
      state.value = State(busy = true)
      route(accounts.restore())
    }
  }

  fun enter(email: String, password: String, name: String?) {
    auth = runTask {
      if (name == null) route(accounts.login(email, password))
      else {
        accounts.register(email, password, name)
        state.value = State(stage = Stage.Login, sent = true)
      }
    }
  }

  fun accept() { auth = runTask { route(accounts.accept(state.value.consent)) } }

  fun logout() {
    paging?.cancel()
    auth?.cancel()
    profileJob?.cancel()
    auth = runTask {
      accounts.logout()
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
        state.update { current ->
          when (update) {
            is FeedUpdate.Bouts -> {
              val old = if (more) current.bouts else emptyList()
              current.copy(bouts = old.appendPage(update.page.items), cursor = update.page.nextCursor,
                currentLive = current.currentLive?.takeIf { more })
            }
            is FeedUpdate.FiltersAvailable -> current.copy(options = update.options)
          }
        }
      }
    }
  }

  fun profile() {
    profileJob = runTask {
      val profile = accounts.profile()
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
