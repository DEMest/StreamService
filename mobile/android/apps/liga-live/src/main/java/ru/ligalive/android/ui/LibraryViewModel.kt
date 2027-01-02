package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.LiveAlerts
import ru.ligalive.android.data.LibraryRepository
import ru.ligalive.android.domain.model.*

@HiltViewModel
class LibraryViewModel @Inject constructor(
  private val repository: LibraryRepository, private val alerts: LiveAlerts
) : ViewModel() {
  private val content = MutableStateFlow(Library())
  val library = content.asStateFlow()
  private val error = MutableStateFlow<UiFailure?>(null)
  val failure = error.asStateFlow()
  private val pending = MutableStateFlow(false)
  val busy = pending.asStateFlow()
  private var observing: Job? = null
  private var action: Job? = null
  private var owner: String? = null

  fun allowed() = alerts.allowed()

  suspend fun observe(viewer: String) = coroutineScope {
    observing = currentCoroutineContext().job
    owner = viewer
    launch {
      repository.observe(viewer).onEach { content.value = it }
        .map { it.alerts && it.instant && it.subscriptions.isNotEmpty() && alerts.allowed() }
        .distinctUntilChanged().collect { active ->
          runUiTask({ error.value = it }) {
            if (active) alerts.connect(viewer) else alerts.disconnect()
          }
        }
    }
    while (isActive) {
      runUiTask({ error.value = it }) {
        repository.refresh(viewer)
        error.value = null
      }
      delay(30_000)
    }
  }

  private fun change(unknown: UiFailure = UiFailure.Unknown, block: suspend (String) -> Unit) {
    val viewer = owner ?: return
    if (pending.value) return
    action = viewModelScope.launch {
      pending.value = true
      error.value = null
      try {
        runUiTask({ error.value = if (it == UiFailure.Unknown) unknown else it }) { block(viewer) }
      } finally {
        pending.value = false
      }
    }
  }

  fun favorite(item: SavedTournament) = change(UiFailure.Favorites) { repository.favorite(it, item) }
  fun subscribe(item: SavedTournament, enable: Boolean) = change(UiFailure.Subscription) { repository.subscribe(it, item, enable) }
  fun instant(enable: Boolean) = change { repository.instant(it, enable) }
  fun notifications(enable: Boolean) = change { repository.notifications(it, enable) }
  fun retry() = change { repository.refresh(it) }

  fun clear() {
    observing?.cancel()
    owner = null
    action?.cancel()
    repository.signOut()
    content.value = Library()
    error.value = null
  }
}
