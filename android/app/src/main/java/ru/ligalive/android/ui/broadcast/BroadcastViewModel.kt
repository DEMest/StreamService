package ru.ligalive.android.ui.broadcast

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BroadcastRepository
import ru.ligalive.android.domain.repository.FeedRepository

data class BroadcastState(
  val broadcast: Broadcast? = null,
  val loading: Boolean = true,
  val failed: Boolean = false,
  val number: Int? = null,
  val muted: Boolean = false,
  val expanded: Boolean = false
) {
  val selected get() = broadcast?.mats?.find { it.number == number }
}

@HiltViewModel
class BroadcastViewModel @Inject constructor(
  private val repository: BroadcastRepository, private val feed: FeedRepository
) : ViewModel() {
  private val state = MutableStateFlow(BroadcastState())
  private val refresh = Channel<Unit>(Channel.CONFLATED)
  val ui = state.asStateFlow()

  fun retry() { refresh.trySend(Unit) }
  fun grid() = state.update { it.copy(expanded = false) }
  fun open(number: Int) = state.update { it.copy(number = number, expanded = true) }
  fun sound(number: Int) = state.update { it.copy(number = number, muted = it.number == number && !it.muted) }

  suspend fun observe() = coroutineScope {
    launch {
      state.map { it.broadcast?.eventId }.distinctUntilChanged().collectLatest { id ->
        if (id != null) feed.scores(id).collect { update ->
          val event = state.value.broadcast ?: return@collect
          if (event.eventId != id) return@collect
          val mat = event.mats.find { it.current?.id == update.id }
          if (mat == null) {
            if (update.status == BoutStatus.Live) retry()
          } else {
            if (update.status != BoutStatus.Live) retry()
            state.update { old ->
              old.copy(broadcast = event.copy(mats = event.mats.map { it.applyScore(update) }))
            }
          }
        }
      }
    }
    while (isActive) {
      try {
        val fresh = repository.firstLive()
        state.update { old ->
          val same = old.broadcast?.eventId == fresh?.eventId
          val mats = fresh?.mats.orEmpty().map { mat ->
            val previous = old.broadcast?.mats?.find { it.number == mat.number }
            val current = previous?.current
            if (same && current != null && current.id == mat.current?.id) {
              mat.copy(clock = previous.clock, current = if (current.revision > mat.current.revision) current else mat.current)
            } else mat
          }
          val selected = mats.find { same && it.number == old.number }
          val first = selected ?: mats.firstOrNull { it.video != null } ?: mats.firstOrNull()
          old.copy(broadcast = fresh?.copy(mats = mats), number = first?.number,
            expanded = old.expanded && selected != null, loading = false, failed = false)
        }
      } catch (_: RepositoryException) {
        state.update { it.copy(loading = false, failed = true) }
      }
      withTimeoutOrNull(if (state.value.failed) 5000L else 30000L) { refresh.receive() }
    }
  }
}
