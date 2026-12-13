package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import ru.ligalive.android.domain.account.LoadProfile
import ru.ligalive.android.domain.model.Profile

data class ProfileUiState(
  val profile: Profile? = null,
  val busy: Boolean = false,
  val failure: UiFailure? = null
)

@HiltViewModel
class ProfileViewModel @Inject constructor(private val loadProfile: LoadProfile) : ViewModel() {
  private val state = MutableStateFlow(ProfileUiState())
  val ui = state.asStateFlow()
  private var request: Job? = null

  fun refresh() {
    request?.cancel()
    request = viewModelScope.launch {
      state.update { it.copy(busy = true, failure = null) }
      runUiTask({ error -> state.update { it.copy(busy = false, failure = error) } }) {
        state.value = ProfileUiState(profile = loadProfile())
      }
    }
  }

  fun clear() {
    request?.cancel()
    state.value = ProfileUiState()
  }
}
