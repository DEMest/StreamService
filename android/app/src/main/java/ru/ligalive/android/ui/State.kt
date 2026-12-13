package ru.ligalive.android.ui

import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.model.*

enum class Stage { Splash, Login, Consent, Home, Offline }

enum class UiFailure(val message: String) {
  InvalidLogin("Проверьте почту и пароль"),
  SessionExpired("Сессия истекла. Войдите снова"),
  Forbidden("Проверьте подтверждение почты и согласие с документами"),
  Conflict("Данные изменились. Обновите приложение и повторите попытку"),
  InvalidInput("Проверьте введённые данные"),
  Unavailable("Сервис временно недоступен"),
  Offline("Нет связи с сервером"),
  Unknown("Не удалось загрузить данные. Попробуйте ещё раз")
}

data class State(
  val stage: Stage = Stage.Splash, val consent: String = "",
  val busy: Boolean = false, val failure: UiFailure? = null, val sent: Boolean = false,
  val currentLive: Bout? = null,
  val bouts: List<Bout> = emptyList(), val filters: Filters = Filters(),
  val options: Options = Options(), val cursor: String? = null, val profile: Profile? = null
) {
  val error get() = failure?.message

  internal fun failed(reason: Failure): State {
    val error = when (reason) {
      Failure.Unauthorized -> if (stage == Stage.Login) UiFailure.InvalidLogin else UiFailure.SessionExpired
      Failure.Forbidden -> UiFailure.Forbidden
      Failure.Conflict -> UiFailure.Conflict
      Failure.InvalidInput -> UiFailure.InvalidInput
      Failure.Unavailable -> UiFailure.Unavailable
      Failure.Offline -> UiFailure.Offline
      Failure.Unknown -> UiFailure.Unknown
    }
    return when {
      reason == Failure.Unauthorized -> State(stage = Stage.Login, failure = error)
      stage == Stage.Splash -> State(stage = Stage.Offline, failure = error)
      else -> copy(failure = error)
    }
  }

  internal fun detail(id: String?): Bout? {
    val row = bouts.find { it.id == id }
    return currentLive?.takeIf { it.id == id && (row == null || it.revision >= row.revision) } ?: row
  }
}

internal fun Account?.toAppState() = when {
  this == null -> State(stage = Stage.Login)
  needsConsent -> State(stage = Stage.Consent, consent = consentVersion)
  else -> State(stage = Stage.Home)
}

internal data class AuthUiState(val consent: Boolean, val sent: Boolean, val busy: Boolean, val error: String?)
internal data class ProfileUiState(val profile: Profile?, val busy: Boolean, val error: String?)

internal fun State.toAuthUiState() = AuthUiState(stage == Stage.Consent, sent, busy, error)
internal fun State.toProfileUiState() = ProfileUiState(profile, busy, error)
