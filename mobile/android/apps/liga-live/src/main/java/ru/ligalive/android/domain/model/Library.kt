package ru.ligalive.android.domain.model

import kotlinx.serialization.Serializable

@Serializable
data class SavedTournament(val id: String, val title: String, val live: Boolean = false)

@Serializable
data class Library(
  val favorites: List<SavedTournament> = emptyList(),
  val subscriptions: List<SavedTournament> = emptyList(),
  val alerts: Boolean = false,
  val instant: Boolean = false,
  val localOnly: Boolean = false,
  val favoritesImported: Boolean = false,
  val pendingAdds: List<String> = emptyList(),
  val pendingRemovals: List<String> = emptyList()
) {
  fun needsRefresh(live: Set<String>) = alerts && instant && subscriptions.any { it.live != (it.id in live) }

  fun toggle(item: SavedTournament): Library {
    val items = if (favorites.any { it.id == item.id }) favorites.filterNot { it.id == item.id }
      else (listOf(item) + favorites).take(200)
    return copy(favorites = items)
  }

  // Храним последнее намерение для каждой закладки до подтверждения сервером.
  fun queue(item: SavedTournament): Library {
    val next = toggle(item)
    val ids = next.favorites.map { it.id }
    val adding = item.id in ids
    return next.copy(
      pendingAdds = if (!favoritesImported) ids.reversed()
        else (pendingAdds + item.id).distinct().filter { it in ids },
      pendingRemovals = if (adding) pendingRemovals - item.id
        else (pendingRemovals + item.id).distinct().takeLast(200)
    )
  }

  fun additions() = if (favoritesImported) pendingAdds else favorites.map { it.id }.reversed()

  // Первый снимок и подписка посреди эфира не являются началом трансляции.
  fun started(current: List<SavedTournament>): List<SavedTournament> {
    if (!alerts) return emptyList()
    val waiting = subscriptions.filterNot { it.live }.mapTo(mutableSetOf()) { it.id }
    return current.filter { it.live && it.id in waiting }.distinctBy { it.id }
  }
}
