package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import ru.ligalive.android.domain.model.Profile
import ru.ligalive.android.domain.repository.AccountRepository

data class ProfileUiState(
  val profile: Profile? = null,
  val busy: Boolean = false,
  val failure: UiFailure? = null,
  val photo: ByteArray? = null
)

internal fun validProfileName(name: String) = name.trim().length in 1..80

@HiltViewModel
class ProfileViewModel @Inject constructor(private val account: AccountRepository) : ViewModel() {
  private val state = MutableStateFlow(ProfileUiState())
  val ui = state.asStateFlow()
  private var request: Job? = null

  private fun request(block: suspend () -> Unit) {
    if (state.value.busy) return
    state.update { it.copy(busy = true, failure = null) }
    request = viewModelScope.launch {
      runUiTask({ error -> state.update { it.copy(busy = false, failure = error) } }) {
        block()
        state.update { it.copy(busy = false) }
      }
    }
  }

  fun refresh() = request { reload() }

  private suspend fun reload() {
    val profile = account.profile()
    state.update { it.copy(profile = profile, photo = null) }
    // Фото требует той же сессии, что и /me. Не кешируем общий URL между аккаунтами.
    if (profile.avatarUrl != null) {
      val bytes = account.avatar()
      state.update { it.copy(photo = bytes) }
    }
  }

  fun rename(name: String) {
    if (!validProfileName(name) || name.trim() == state.value.profile?.displayName) return
    request {
      val profile = account.rename(name.trim())
      state.update { it.copy(profile = profile) }
    }
  }

  fun setAvatar(jpeg: ByteArray?) = request {
    account.setAvatar(jpeg)
    reload()
  }

  fun clear() {
    request?.cancel()
    state.value = ProfileUiState()
  }
}
