package ru.ligalive.android.domain.feed

import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.model.BoutUpdate

internal fun List<Bout>.withUpdate(update: BoutUpdate): List<Bout> {
  val index = indexOfFirst { it.id == update.id }
  if (index < 0) return this
  val updated = this[index].update(update)
  if (updated === this[index]) return this
  return toMutableList().apply { set(index, updated) }
}

internal fun List<Bout>.appendPage(page: List<Bout>) = (this + page).distinctBy(Bout::id)
