package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import retrofit2.HttpException
import ru.ligalive.android.domain.*
import java.io.IOException
import javax.inject.Inject

enum class Stage { Splash, Login, Consent, Home, Offline }
data class State(
  val stage: Stage = Stage.Splash, val consent: String = "",
  val busy: Boolean = false, val error: String? = null, val sent: Boolean = false,
  val bouts: List<Bout> = emptyList(), val filters: Filters = Filters(),
  val options: Options = Options(), val cursor: String? = null, val profile: Profile? = null
)

@HiltViewModel
class LigaViewModel @Inject constructor(private val repo: Repository) : ViewModel() {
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
      val status = (e as? HttpException)?.code()
      val message = when {
        status == 401 && state.value.stage == Stage.Login -> "Проверьте почту и пароль"
        status == 401 -> "Сессия истекла. Войдите снова"
        status == 403 -> "Проверьте подтверждение почты и согласие с документами"
        status == 409 -> "Данные изменились. Обновите приложение и повторите попытку"
        status == 400 -> "Проверьте введённые данные"
        status == 503 -> "Сервис временно недоступен"
        e is IOException -> "Нет связи с сервером"
        else -> "Не удалось загрузить данные. Попробуйте ещё раз"
      }
      state.update {
        when {
          status == 401 -> State(stage = Stage.Login, error = message)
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
      route(repo.restore())
    }
  }

  fun enter(email: String, password: String, name: String?) {
    auth = runTask {
      if (name == null) route(repo.login(email, password))
      else {
        repo.register(email, password, name)
        state.value = State(stage = Stage.Login, sent = true)
      }
    }
  }

  fun accept() { auth = runTask { route(repo.accept(state.value.consent)) } }

  fun logout() {
    paging?.cancel()
    auth?.cancel()
    profileJob?.cancel()
    auth = runTask {
      repo.logout()
      route(null)
    }
  }

  fun feed(filters: Filters = state.value.filters, more: Boolean = false) {
    val cursor = if (more) state.value.cursor ?: return else null
    paging?.cancel()
    state.update { if (filters == it.filters) it else it.copy(filters = filters, bouts = emptyList(), cursor = null) }
    paging = runTask {
      val page = repo.page(filters, cursor)
      state.update {
        val old = if (more) it.bouts else emptyList()
        it.copy(bouts = (old + page.items).distinctBy(Bout::id), cursor = page.nextCursor)
      }
      if (!more) {
        val options = repo.options()
        state.update { it.copy(options = options) }
      }
    }
  }

  fun profile() {
    profileJob = runTask {
      val profile = repo.profile()
      state.update { it.copy(profile = profile) }
    }
  }

  fun like(bout: Bout) {
    runTask {
      val result = repo.like(bout)
      state.update { s -> s.copy(bouts = s.bouts.map {
        if (it.id == bout.id) it.copy(liked = result.liked, likeCount = result.likeCount) else it
      }) }
    }
  }

  suspend fun observe(event: String) {
    repo.scores(event).collect { score ->
      state.update { s -> s.copy(bouts = s.bouts.map { it.update(score) }) }
    }
  }
}
