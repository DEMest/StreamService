package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import ru.ligalive.android.R
import ru.ligalive.android.data.AccessRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.model.*

enum class AccessStep { Login, VerifyEmail, Forgot, Reset, Backup, Address, Recheck }

enum class Stage { Splash, Login, Consent, Home, Offline }

data class AuthUiState(
  val stage: Stage = Stage.Splash,
  val step: AccessStep = AccessStep.Login,
  val notice: Int? = null,
  val viewer: String = "",
  val consentVersion: String = "",
  val busy: Boolean = false,
  val challenge: EmailChallenge? = null,
  val recovery: Account? = null,
  val failure: UiFailure? = null
) {
  val consent get() = stage == Stage.Consent

  internal fun failed(error: UiFailure) = when {
    error == UiFailure.Confirmation -> AuthUiState(stage = Stage.Login, step = AccessStep.Recheck)
    challenge != null && error == UiFailure.InvalidInput -> copy(busy = false, failure = UiFailure.InvalidCode)
    step == AccessStep.Backup && error == UiFailure.SessionExpired -> copy(busy = false, failure = UiFailure.InvalidLogin)
    step == AccessStep.Recheck && error == UiFailure.SessionExpired -> AuthUiState(stage = Stage.Login, failure = error)
    step in listOf(AccessStep.VerifyEmail, AccessStep.Reset) && error == UiFailure.InvalidInput ->
      copy(busy = false, failure = UiFailure.InvalidLink)
    step == AccessStep.Address && error == UiFailure.Conflict -> copy(busy = false, failure = UiFailure.EmailTaken)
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
  private val signOut: Logout,
  private val access: AccessRepository
) : ViewModel() {
  private val state = MutableStateFlow(AuthUiState())
  val ui = state.asStateFlow()
  private var task: Job? = null

  private var grant: String? = null
  val confirmation = access.confirmation.asStateFlow()

  init { restore() }

  private fun submit(block: suspend () -> AuthUiState) {
    task?.cancel()
    task = viewModelScope.launch {
      state.update { it.copy(busy = true, failure = null, notice = null) }
      runUiTask({ failure -> state.update { it.failed(failure) } }) {
        state.value = block()
      }
    }
  }

  fun dismiss() = state.update { it.copy(failure = null, notice = null) }

  fun show(step: AccessStep) {
    if (state.value.busy) return
    grant = null
    state.value = AuthUiState(stage = Stage.Login, step = step)
  }

  fun requireConfirmation() {
    task?.cancel()
    state.value = AuthUiState(stage = Stage.Login, step = AccessStep.Recheck)
  }

  fun forgot(email: String) = submit {
    access.forgot(email)
    AuthUiState(stage = Stage.Login, step = AccessStep.Reset, notice = R.string.reset_sent)
  }

  fun finishLink(token: String, password: String) = submit {
    if (state.value.step == AccessStep.VerifyEmail) access.verifyEmail(token, password).toAuthState()
    else {
      access.reset(token, password)
      AuthUiState(stage = Stage.Login, notice = R.string.password_changed)
    }
  }

  fun recover(email: String, password: String, backup: String) = submit {
    grant = access.recover(email, password, backup)
    AuthUiState(stage = Stage.Login, step = AccessStep.Address)
  }

  fun editAddress() {
    if (state.value.step == AccessStep.Address && !state.value.busy) {
      state.value = AuthUiState(stage = Stage.Login, step = AccessStep.Address)
    }
  }

  fun address(email: String) = submit {
    val pending = access.address(requireNotNull(grant), email)
    AuthUiState(stage = Stage.Login, step = AccessStep.Address, challenge = pending)
  }

  fun recheck() = submit {
    AuthUiState(stage = Stage.Login, step = AccessStep.Recheck, challenge = access.recheck())
  }

  fun resend() {
    val pending = state.value.challenge ?: return
    submit {
      val next = when (state.value.step) {
        AccessStep.Address -> access.resendAddress(requireNotNull(grant), pending.id)
        AccessStep.Recheck -> access.recheck(pending.id)
        else -> access.resendLogin(pending)
      }
      state.value.copy(challenge = next, busy = false, notice = R.string.code_sent)
    }
  }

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
      AuthUiState(stage = Stage.Login, step = AccessStep.VerifyEmail, notice = R.string.confirm_email)
    }
  }

  fun verify(code: String, trust: Boolean) {
    val challenge = state.value.challenge ?: return
    submit {
      when (state.value.step) {
        AccessStep.Address -> {
          access.confirmAddress(requireNotNull(grant), challenge.id, code)
          grant = null
          AuthUiState(stage = Stage.Login, notice = R.string.address_changed)
        }
        AccessStep.Recheck -> {
          access.resume(challenge.id, code)
          state.value = AuthUiState(busy = true)
          restoreAccount().toAuthState()
        }
        else -> login.verify(challenge, code, trust).toAuthState()
      }
    }
  }

  fun continueLogin() {
    grant = null
    state.value = state.value.recovery?.copy(recoveryCodes = emptyList()).toAuthState()
  }

  fun accept() = submit { acceptConsent(state.value.consentVersion).toAuthState() }

  fun expire() {
    task?.cancel()
    state.value = AuthUiState(stage = Stage.Login, failure = UiFailure.SessionExpired)
  }

  fun credentialsChanged(email: String, notice: Int) = submit {
    // Сервер уже отозвал сеансы. Не запускаем запросы профиля во время выхода.
    state.value = AuthUiState(busy = true)
    signOut()
    access.forgetTrust(email)
    AuthUiState(stage = Stage.Login, notice = notice)
  }

  fun logout() = submit {
    signOut()
    AuthUiState(stage = Stage.Login)
  }
}
