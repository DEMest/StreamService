package ru.ligalive.android.domain.broadcast

import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BroadcastRepository

class LoadBroadcast(private val repository: BroadcastRepository) {
  suspend operator fun invoke(eventId: String?) = repository.live(eventId)
}

// Пока загружалось расписание, табло могло прислать более свежий счёт.
internal fun Broadcast.mergeScores(previous: Broadcast?): Broadcast {
  if (previous == null || previous.eventId != eventId) return this
  val oldMats = previous.mats.associateBy { it.number }
  return copy(mats = mats.map { mat ->
    val old = oldMats[mat.number]
    val current = old?.current
    if (current == null || current.id != mat.current?.id) mat
    else mat.copy(clock = old.clock, current = if (current.revision > mat.current.revision) current else mat.current)
  })
}

internal data class ScoreChange(val broadcast: Broadcast, val refresh: Boolean)

internal fun Broadcast.applyUpdate(update: BoutUpdate): ScoreChange {
  val known = mats.any { it.current?.id == update.id }
  val updated = if (known) copy(mats = mats.map { it.applyScore(update) }) else this
  return ScoreChange(updated, known != (update.status == BoutStatus.Live))
}
