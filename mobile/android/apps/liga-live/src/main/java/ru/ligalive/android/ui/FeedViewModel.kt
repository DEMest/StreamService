package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.domain.model.*

@HiltViewModel
class FeedViewModel @Inject constructor(
  private val toggleBoutLike: ToggleBoutLike,
  private val observeScores: ObserveScores,
  private val loadFeed: LoadFeed
) : ViewModel() {
  private val state = MutableStateFlow(FeedUiState())
  val ui = state.asStateFlow()
  private var paging: Job? = null
  private var liking: Job? = null

  fun dismiss() = state.update { it.copy(failure = null) }

  fun clear() {
    paging?.cancel()
    liking?.cancel()
    state.value = FeedUiState()
  }

  // Лайк может завершиться во время обновления страницы.
  private var activeTasks = 0

  private fun runTask(block: suspend () -> Unit) = viewModelScope.launch {
    activeTasks++
    state.update { it.copy(busy = true, failure = null) }
    try {
      runUiTask({ error -> state.update { it.copy(failure = error) } }, block)
    } finally {
      activeTasks--
      if (activeTasks == 0) state.update { it.copy(busy = false) }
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

  // Текущая схватка ковра может не подходить под фильтры ленты.
  fun openLive(bout: Bout) {
    state.update { it.copy(currentLive = bout) }
  }

  fun like(bout: Bout) {
    if (liking?.isActive == true) return
    liking = runTask {
      val result = toggleBoutLike(bout)
      state.update { it.withLike(bout.id, result) }
    }
  }

  suspend fun observe(event: String) {
    observeScores(event).collect { update -> state.update { it.withScore(update) } }
  }
}
