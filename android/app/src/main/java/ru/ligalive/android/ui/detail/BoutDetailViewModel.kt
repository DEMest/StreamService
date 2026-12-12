package ru.ligalive.android.ui.detail

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BoutRepository

sealed interface Moments {
  data object Idle : Moments
  data object Loading : Moments
  data object Failed : Moments
  data class Ready(val items: List<Highlight>) : Moments
}

data class BoutDetailUiState(
  val back: Boolean = false,
  val moments: Moments = Moments.Idle,
  val live: Bout? = null
)

@HiltViewModel
class BoutDetailViewModel @Inject constructor(private val repository: BoutRepository) : ViewModel() {
  private val state = MutableStateFlow(BoutDetailUiState())
  val ui = state.asStateFlow()

  fun flip(bout: Bout) {
    if (bout.status != BoutStatus.Finished) return
    state.update { it.copy(back = !it.back) }
    if (state.value.back && state.value.moments == Moments.Idle) load(bout)
  }

  fun load(bout: Bout) {
    if (bout.recording == null) {
      state.update { it.copy(moments = Moments.Ready(emptyList())) }
      return
    }
    state.update { it.copy(moments = Moments.Loading) }
    viewModelScope.launch {
      val result = try {
        Moments.Ready(repository.highlights(bout))
      } catch (_: RepositoryException) {
        Moments.Failed
      }
      state.update { it.copy(moments = result) }
    }
  }

  suspend fun observeMat(bout: Bout) {
    if (bout.status != BoutStatus.Finished || bout.venueNumber == null) {
      state.value = BoutDetailUiState()
      return
    }
    while (currentCoroutineContext().isActive) {
      val live = try {
        repository.currentOnMat(bout)
      } catch (_: RepositoryException) {
        null
      }
      state.update { it.copy(live = live) }
      delay(15_000)
    }
  }
}
