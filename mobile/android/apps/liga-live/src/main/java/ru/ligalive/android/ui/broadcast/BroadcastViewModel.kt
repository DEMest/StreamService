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
import ru.ligalive.android.domain.broadcast.*
import ru.ligalive.android.domain.feed.ObserveScores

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

  internal fun refreshed(fresh: Broadcast?): BroadcastState {
    val merged = fresh?.mergeScores(broadcast)
    val mats = merged?.mats.orEmpty()
    val next = if (number != null) mats.find { it.number == number }
      else mats.firstOrNull { it.video != null } ?: mats.firstOrNull()
    return copy(broadcast = merged, number = next?.number ?: number,
      expanded = expanded && next != null, loading = false, failed = false)
  }
}

@HiltViewModel
class BroadcastViewModel @Inject constructor(
  private val loadBroadcast: LoadBroadcast, private val observeScores: ObserveScores,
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
    selectEvent(live?.eventId, live?.venueNumber, false)
  }

  fun selectEvent(eventId: String?, number: Int?, expanded: Boolean) {
    val session = state.value.session + 1
    saved["session"] = session
    saved["eventId"] = eventId
    saved["mat"] = number
    saved["expanded"] = expanded
    saved["muted"] = false
    state.value = BroadcastState(session = session, number = number, expanded = expanded)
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
    val scores = launch {
      state.map { it.broadcast?.eventId }.distinctUntilChanged().collectLatest { id ->
        if (id != null) observeScores(id).collect { update ->
          val event = state.value.broadcast ?: return@collect
          if (state.value.session != session || event.eventId != id) return@collect
          val change = event.applyUpdate(update)
          if (change.refresh) retry()
          if (change.broadcast !== event) state.update { it.copy(broadcast = change.broadcast) }
        }
      }
    }
    while (isActive && session == state.value.session) {
      try {
        // Порядок активных турниров меняется. Номер ковра уникален только внутри турнира.
        val fresh = loadBroadcast(saved["eventId"])
        if (session != state.value.session) break
        if (fresh != null) saved["eventId"] = fresh.eventId
        state.update { it.refreshed(fresh) }
      } catch (_: RepositoryException) {
        if (session == state.value.session) state.update { it.copy(loading = false, failed = true) }
      }
      withTimeoutOrNull(if (state.value.failed) 5000L else 30000L) { refresh.receive() }
    }
    scores.cancel()
  }
}
