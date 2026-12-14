package ru.ligalive.android.ui

import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.domain.model.*

data class FeedUiState(
  val bouts: List<Bout> = emptyList(),
  val filters: Filters = Filters(),
  val options: Options = Options(),
  val busy: Boolean = false,
  val failure: UiFailure? = null,
  val cursor: String? = null,
  val currentLive: Bout? = null
) {
  val showEmpty get() = bouts.isEmpty() && !busy && failure == null
  val nextPage get() = cursor?.takeIf { !busy && failure == null }

  internal fun detail(id: String?): Bout? {
    val row = bouts.find { it.id == id }
    return currentLive?.takeIf { it.id == id && (row == null || it.revision >= row.revision) } ?: row
  }
}

// Ответ на лайк может прийти после обновления счёта или смены текущей схватки.
internal fun FeedUiState.withLike(id: String, result: Like): FeedUiState {
  fun applyLike(row: Bout) = if (row.id == id) row.copy(like = result) else row
  return copy(bouts = bouts.map(::applyLike), currentLive = currentLive?.let(::applyLike))
}

internal fun FeedUiState.withScore(update: BoutUpdate): FeedUiState {
  val rows = bouts.withUpdate(update)
  val live = currentLive?.update(update)
  return if (rows === bouts && live === currentLive) this else copy(bouts = rows, currentLive = live)
}

internal fun FeedUiState.withPage(update: FeedUpdate, more: Boolean) = when (update) {
  is FeedUpdate.Bouts -> {
    val old = if (more) bouts else emptyList()
    copy(bouts = old.appendPage(update.page.items), cursor = update.page.nextCursor,
      currentLive = currentLive?.takeIf { more })
  }
  is FeedUpdate.FiltersAvailable -> copy(options = update.options)
}
