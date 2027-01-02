package ru.ligalive.android.ui

import androidx.annotation.StringRes
import kotlinx.coroutines.CancellationException
import ru.ligalive.android.R
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException

enum class UiFailure(@StringRes val messageId: Int) {
  Confirmation(R.string.require_confirmation),
  RateLimited(R.string.access_limit),
  EmailTaken(R.string.email_taken),
  InvalidLink(R.string.invalid_link),
  InvalidCode(R.string.invalid_code),
  InvalidLogin(R.string.error_login),
  SessionExpired(R.string.error_session),
  Forbidden(R.string.error_forbidden),
  Conflict(R.string.error_conflict),
  InvalidInput(R.string.error_input),
  Unavailable(R.string.error_service),
  Offline(R.string.error_offline),
  Favorites(R.string.favorites_failed),
  Subscription(R.string.subscription_failed),
  Unknown(R.string.error_load)
}

internal suspend fun runUiTask(onError: (UiFailure) -> Unit, block: suspend () -> Unit) {
  try {
    block()
  } catch (e: CancellationException) {
    throw e
  } catch (e: Exception) {
    val reason = (e as? RepositoryException)?.failure ?: Failure.Unknown
    val error = when (reason) {
      Failure.Unauthorized -> UiFailure.SessionExpired
      Failure.Confirmation -> UiFailure.Confirmation
      Failure.RateLimited -> UiFailure.RateLimited
      Failure.Forbidden -> UiFailure.Forbidden
      Failure.Conflict -> UiFailure.Conflict
      Failure.InvalidInput -> UiFailure.InvalidInput
      Failure.Unavailable -> UiFailure.Unavailable
      Failure.Offline -> UiFailure.Offline
      Failure.Unknown -> UiFailure.Unknown
    }
    onError(error)
  }
}
