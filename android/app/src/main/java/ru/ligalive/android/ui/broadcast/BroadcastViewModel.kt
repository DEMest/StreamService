package ru.ligalive.android.ui.broadcast

import androidx.lifecycle.ViewModel
import androidx.lifecycle.SavedStateHandle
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
  val session: Int = 0,
  val loading: Boolean = true,
  val failed: Boolean = false,
  val number: Int? = null,
  val muted: Boolean = false,
  val expanded: Boolean = false
) {
  val returnMat get() = selected?.takeIf { it.video != null || it.current != null }
  val selected get() = broadcast?.mats?.find { it.number == number }
}

@HiltViewModel
class BroadcastViewModel @Inject constructor(
  private val repository: BroadcastRepository, private val feed: FeedRepository,
  private val saved: SavedStateHandle
) : ViewModel() {
  private val state = MutableStateFlow(BroadcastState(
    session = saved["session"] ?: 0,
    muted = saved["muted"] ?: false,
    number = saved.get<Int>("mat")?.takeIf { it >= 0 },
    expanded = saved["expanded"] ?: false
  ))
  private val refresh = Channel<Unit>(Channel.CONFLATED)
  val ui = state.asStateFlow()

  fun select(bout: Bout? = null) {
    val live = bout?.takeIf { it.status == BoutStatus.Live }
    val session = state.value.session + 1
    saved["session"] = session
    saved["eventId"] = live?.eventId
    saved["mat"] = live?.venueNumber
    saved["expanded"] = false
    saved["muted"] = false
    state.value = BroadcastState(session = session, number = live?.venueNumber)
  }

  fun clear() {
    listOf("eventId", "mat", "expanded", "muted", "session").forEach { saved.remove<Any>(it) }
    state.value = BroadcastState()
  }

  fun retry() { refresh.trySend(Unit) }
  fun grid() {
    saved["expanded"] = false
    state.update { it.copy(expanded = false) }
  }

  fun open(number: Int) {
    saved["mat"] = number
    saved["expanded"] = true
    state.update { it.copy(number = number, expanded = true) }
  }

  fun sound(number: Int) {
    saved["mat"] = number
    state.update { it.copy(number = number, muted = it.number == number && !it.muted) }
    saved["muted"] = state.value.muted
  }

  suspend fun observe() = coroutineScope {
    val session = state.value.session
    launch {
      state.map { it.broadcast?.eventId }.distinctUntilChanged().collectLatest { id ->
        if (id != null) feed.scores(id).collect { update ->
          val event = state.value.broadcast ?: return@collect
          if (state.value.session != session || event.eventId != id) return@collect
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
    while (isActive && session == state.value.session) {
      try {
        // Порядок активных турниров меняется. Номер ковра уникален только внутри турнира.
        val fresh = repository.live(saved["eventId"])
        if (session != state.value.session) break
        if (fresh != null) saved["eventId"] = fresh.eventId
        state.update { old ->
          val same = old.broadcast?.eventId == fresh?.eventId
          val mats = fresh?.mats.orEmpty().map { mat ->
            val previous = old.broadcast?.mats?.find { it.number == mat.number }
            val current = previous?.current
            if (same && current != null && current.id == mat.current?.id) {
              mat.copy(clock = previous.clock, current = if (current.revision > mat.current.revision) current else mat.current)
            } else mat
          }
          val selected = if (old.number != null) mats.find { it.number == old.number }
            else mats.firstOrNull { it.video != null } ?: mats.firstOrNull()
          old.copy(broadcast = fresh?.copy(mats = mats), number = selected?.number ?: old.number,
            expanded = old.expanded && selected != null, loading = false, failed = false)
        }
      } catch (_: RepositoryException) {
        if (session == state.value.session) state.update { it.copy(loading = false, failed = true) }
      }
      withTimeoutOrNull(if (state.value.failed) 5000L else 30000L) { refresh.receive() }
    }
  }
}
