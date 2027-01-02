package ru.ligalive.android.domain.model

import kotlinx.serialization.Serializable

@Serializable
data class SavedTournament(val id: String, val title: String, val live: Boolean = false)

@Serializable
data class Library(
  val favorites: List<SavedTournament> = emptyList(),
  val subscriptions: List<SavedTournament> = emptyList(),
  val alerts: Boolean = false,
  val instant: Boolean = false
) {
  fun needsRefresh(live: Set<String>) = alerts && instant && subscriptions.any { it.live != (it.id in live) }

  fun toggle(item: SavedTournament): Library {
    val items = if (favorites.any { it.id == item.id }) favorites.filterNot { it.id == item.id }
      else (listOf(item) + favorites).take(200)
    return copy(favorites = items)
  }

  // Первый снимок и подписка посреди эфира не являются началом трансляции.
  fun started(current: List<SavedTournament>): List<SavedTournament> {
    if (!alerts) return emptyList()
    val waiting = subscriptions.filterNot { it.live }.mapTo(mutableSetOf()) { it.id }
    return current.filter { it.live && it.id in waiting }.distinctBy { it.id }
  }
}
