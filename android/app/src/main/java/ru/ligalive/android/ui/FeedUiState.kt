package ru.ligalive.android.ui

import ru.ligalive.android.domain.feed.withUpdate
import ru.ligalive.android.domain.model.*

internal data class FeedUiState(
  val bouts: List<Bout>,
  val filters: Filters,
  val options: Options,
  val busy: Boolean,
  val error: String?,
  val cursor: String?
) {
  val showEmpty get() = bouts.isEmpty() && !busy && error == null
  val nextPage get() = cursor?.takeIf { !busy && error == null }
}

internal fun State.toFeedUiState() = FeedUiState(bouts, filters, options, busy, error, cursor)

// Ответ на лайк может прийти после обновления счёта или смены текущей схватки.
internal fun State.withLike(id: String, result: Like): State {
  fun applyLike(row: Bout) = if (row.id == id) row.copy(like = result) else row
  return copy(bouts = bouts.map(::applyLike), currentLive = currentLive?.let(::applyLike))
}

internal fun State.withScore(update: BoutUpdate): State {
  val rows = bouts.withUpdate(update)
  val live = currentLive?.update(update)
  return if (rows === bouts && live === currentLive) this else copy(bouts = rows, currentLive = live)
}
