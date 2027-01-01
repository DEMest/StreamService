package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.model.*

enum class Stage { Splash, Login, Consent, Home, Offline }

data class AuthUiState(
  val stage: Stage = Stage.Splash,
  val viewer: String = "",
  val consentVersion: String = "",
  val busy: Boolean = false,
  val sent: Boolean = false,
  val challenge: EmailChallenge? = null,
  val recovery: Account? = null,
  val failure: UiFailure? = null
) {
  val consent get() = stage == Stage.Consent

  internal fun failed(error: UiFailure) = when {
    challenge != null && error == UiFailure.SessionExpired -> copy(busy = false, failure = UiFailure.InvalidCode)
    error == UiFailure.SessionExpired -> AuthUiState(stage = Stage.Login,
      failure = if (stage == Stage.Login) UiFailure.InvalidLogin else error)
    stage == Stage.Splash -> AuthUiState(stage = Stage.Offline, failure = error)
    else -> copy(failure = error, busy = false)
  }
}

internal fun LoginResult?.toAuthState(): AuthUiState = when (this) {
  null -> AuthUiState(stage = Stage.Login)
  is EmailChallenge -> AuthUiState(stage = Stage.Login, challenge = this)
  is Account -> when {
    recoveryCodes.isNotEmpty() -> AuthUiState(stage = Stage.Login, recovery = this)
    needsConsent -> AuthUiState(stage = Stage.Consent, consentVersion = consentVersion)
    else -> AuthUiState(stage = Stage.Home, viewer = id)
  }
}

@HiltViewModel
class AuthViewModel @Inject constructor(
  private val restoreAccount: RestoreAccount,
  private val login: Login,
  private val register: Register,
  private val acceptConsent: AcceptConsent,
  private val signOut: Logout
) : ViewModel() {
  private val state = MutableStateFlow(AuthUiState())
  val ui = state.asStateFlow()
  private var task: Job? = null

  init { restore() }

  private fun submit(block: suspend () -> AuthUiState) {
    task?.cancel()
    task = viewModelScope.launch {
      state.update { it.copy(busy = true, failure = null, sent = false) }
      runUiTask({ failure -> state.update { it.failed(failure) } }) {
        state.value = block()
      }
    }
  }

  fun dismiss() = state.update { it.copy(failure = null, sent = false) }

  fun restore() {
    state.value = AuthUiState()
    submit { restoreAccount().toAuthState() }
  }

  fun retryOffline() {
    val current = state.value
    if (current.stage != Stage.Offline || current.busy || current.failure != UiFailure.Offline) return
    task = viewModelScope.launch {
      state.update { it.copy(busy = true) }
      runUiTask({ failure -> state.update { it.failed(failure) } }) {
        state.value = restoreAccount().toAuthState()
      }
    }
  }

  fun enter(email: String, password: String, name: String?) = submit {
    if (name == null) login(email, password).toAuthState()
    else {
      register(email, password, name)
      AuthUiState(stage = Stage.Login, sent = true)
    }
  }

  fun verify(code: String) {
    val challenge = state.value.challenge ?: return
    submit { login.verify(challenge, code).toAuthState() }
  }

  fun continueLogin() {
    state.value = state.value.recovery?.copy(recoveryCodes = emptyList()).toAuthState()
  }

  fun accept() = submit { acceptConsent(state.value.consentVersion).toAuthState() }

  fun expire() {
    task?.cancel()
    state.value = AuthUiState(stage = Stage.Login, failure = UiFailure.SessionExpired)
  }

  fun logout() = submit {
    signOut()
    AuthUiState(stage = Stage.Login)
  }
}
