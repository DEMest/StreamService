package ru.ligalive.android.ui

import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.repository.TournamentRepository
import ru.ligalive.android.domain.feed.ObserveScores
import ru.ligalive.android.domain.model.*

internal data class Selection(
  val section: String = "", val mat: Int? = null, val category: String? = null
)

internal data class TournamentState(
  val events: List<Tournament> = emptyList(), val partial: Boolean = false,
  val detail: Tournament? = null, val rows: List<TournamentRow> = emptyList(),
  val cursor: String? = null, val loading: Boolean = true, val failure: UiFailure? = null
)

// У каталога и открытого турнира разные записи в стеке навигации и независимые курсоры.
@HiltViewModel
class TournamentViewModel @Inject constructor(
  private val repository: TournamentRepository, private val scores: ObserveScores
) : ViewModel() {
  private val state = MutableStateFlow(TournamentState())
  internal val ui = state.asStateFlow()
  private var previous: Triple<String?, Map<String, String>, Selection>? = null

  private var paged = false
  private val requests = MutableSharedFlow<Boolean>(extraBufferCapacity = 1)

  internal fun request(more: Boolean) { requests.tryEmit(more) }

  internal suspend fun observe(id: String?, filters: Map<String, String>, selection: Selection) = coroutineScope {
    val key = Triple(id, filters, selection)
    if (previous != key) {
      paged = false
      state.value = TournamentState(detail = state.value.detail?.takeIf { it.id == id })
      previous = key
    }
    launch {
      state.map { it.detail?.takeIf { event -> event.local && event.live > 0 }?.id }
        .distinctUntilChanged().collectLatest { event ->
          if (event != null) scores(event).collect { update ->
            state.update { current ->
              val index = current.rows.indexOfFirst { it.bout?.id == update.id }
              if (index < 0) return@update current
              val row = current.rows[index]
              val next = row.bout?.update(update)
              if (next === row.bout) current else current.copy(rows = current.rows.toMutableList().apply {
                set(index, row.copy(bout = next))
              })
            }
          }
        }
    }
    requests.onStart { if (!paged || state.value.loading) emit(paged) }.collectLatest { more ->
      if (filters.containsKey("q") && !more) delay(300)
      load(id, filters, selection, more)
      while (!paged && state.value.failure == null) {
        delay(if (id == null) 60000L else 30000L)
        load(id, filters, selection, false)
      }
    }
  }

  private suspend fun load(id: String?, filters: Map<String, String>, selection: Selection, more: Boolean) {
    val old = state.value
    val cursor = if (more) old.cursor ?: return else null
    state.value = old.copy(loading = more || old.loading || old.failure != null, failure = null)
    runUiTask({ error -> state.update { it.copy(loading = false, failure = error) } }) {
      if (id == null) {
        val page = repository.list(filters, cursor)
        val items = if (more) old.events + page.events else page.events
        state.value = TournamentState(events = items.distinctBy { it.id }, partial = page.partial,
          cursor = page.cursor, loading = false)
      } else {
        val event = if (more) requireNotNull(old.detail) else repository.detail(id)
        state.update { it.copy(detail = event) }
        val category = selection.category ?: event.categories.keys.firstOrNull()
        val section = selection.section.takeIf { it in event.sections } ?: event.sections.firstOrNull()
        val page = try {
          if (section == null) Page(emptyList())
          else repository.rows(event, section, selection.mat, category, cursor)
        } catch (e: RepositoryException) {
          // BOUT_FEED_CHANGED: курсор привязан к прежнему порядку схваток.
          // Сбрасываем его до запроса, чтобы и ручной повтор начал с первой страницы.
          if (cursor == null || e.failure != Failure.Conflict) throw e
          paged = false
          state.update { it.copy(cursor = null) }
          return@runUiTask load(id, filters, selection, more = false)
        }
        val current = state.value.rows
        val rows = if (more) (current + page.items).distinctBy { it.bout?.id } else {
          val existing = current.mapNotNull { it.bout }.associateBy { it.id }
          page.items.map { row ->
            val last = existing[row.bout?.id]
            if (last != null && last.revision > requireNotNull(row.bout).revision) row.copy(bout = last) else row
          }
        }
        state.value = TournamentState(detail = event, rows = rows, cursor = page.nextCursor, loading = false)
      }
      paged = more
    }
  }
}
