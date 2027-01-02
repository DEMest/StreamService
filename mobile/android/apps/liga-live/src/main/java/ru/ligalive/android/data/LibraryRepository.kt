package ru.ligalive.android.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.LiveAlerts
import ru.ligalive.android.data.dto.FavoriteChangesDto
import ru.ligalive.android.domain.model.*

private val Context.libraryStore by preferencesDataStore("tournament-library")

@Singleton
class LibraryRepository @Inject constructor(
  @ApplicationContext context: Context, private val api: Api, private val sessions: SessionManager,
  private val alerts: LiveAlerts
) {
  private val store = context.libraryStore
  private val lock = Mutex()
  private fun key(viewer: String) = stringPreferencesKey("${BuildConfig.API}:$viewer")
  private fun decode(raw: String?) = raw?.let { json.decodeFromString<Library>(it) } ?: Library()

  fun observe(viewer: String) = store.data.map { decode(it[key(viewer)]) }.distinctUntilChanged()

  private suspend fun update(viewer: String, change: (Library) -> Library) {
    val field = key(viewer)
    store.edit { it[field] = json.encodeToString(change(decode(it[field]))) }
  }

  suspend fun favorite(viewer: String, item: SavedTournament) = lock.withLock {
    update(viewer) { it.queue(item) }
    syncFavorites(viewer)
  }

  private suspend fun syncFavorites(viewer: String) = repositoryCall {
    val old = observe(viewer).first()
    val added = old.additions()
    val result = optionalEndpoint {
      sessions.authorized {
        if (added.isEmpty() && old.pendingRemovals.isEmpty()) api.favorites()
        else api.updateFavorites(FavoriteChangesDto(viewer, added, old.pendingRemovals))
      }
    }
    if (result == null) {
      // Очередь остаётся у владельца до успешного ответа новой версии API.
      if (!old.localOnly) update(viewer) { it.copy(localOnly = true) }
      return@repositoryCall
    }
    require(result.viewer == viewer)
    val known = old.favorites.associateBy { it.id }
    // Для внешних турниров у API закладок нет локальной карточки. Дозагружаем
    // небольшими порциями, не обходя весь каталог при входе на новом телефоне.
    var budget = 3
    val current = result.items.asReversed().map { row ->
      var title = row.title ?: known[row.id]?.title
      if (':' in row.id && (title == null || title == row.id) && budget-- > 0) {
        try {
          title = sessions.authorized { api.tournament(row.id) }.title
        } catch (_: retrofit2.HttpException) { }
        catch (_: java.io.IOException) { }
      }
      SavedTournament(row.id, title ?: row.id, known[row.id]?.live == true)
    }
    update(viewer) { it.copy(favorites = current, favoritesImported = true, localOnly = false,
      pendingAdds = emptyList(), pendingRemovals = emptyList()) }
  }

  suspend fun subscribe(viewer: String, item: SavedTournament, enable: Boolean) = lock.withLock {
    val result = repositoryCall {
      sessions.authorized { if (enable) api.subscribe(item.id) else api.unsubscribe(item.id) }
    }
    update(viewer) { old ->
      val other = old.subscriptions.filterNot { it.id == item.id }
      old.copy(subscriptions = if (result.subscribed) listOf(item) + other else other)
    }
    if (!result.subscribed) alerts.dismiss(item.id)
  }

  suspend fun notifications(viewer: String, enable: Boolean) = lock.withLock {
    if (enable) alerts.enable(viewer) else alerts.cancel()
    update(viewer) { it.copy(alerts = enable, instant = it.instant && enable) }
  }

  suspend fun instant(viewer: String, enable: Boolean) = lock.withLock {
    update(viewer) { it.copy(instant = enable && it.alerts) }
  }

  suspend fun receive(viewer: String, live: Set<String>): Boolean {
    val saved = observe(viewer).first()
    if (!saved.instant || !saved.alerts || !alerts.scheduled(viewer) || !alerts.allowed()) return false
    if (saved.needsRefresh(live)) refresh(viewer, background = true)
    return true
  }

  fun signOut() = alerts.cancel()

  suspend fun refresh(viewer: String, background: Boolean = false) = lock.withLock {
    if (background) {
      if (!alerts.scheduled(viewer) || !alerts.allowed()) return@withLock
      if (!sessions.restore()) return@withLock
      val account = repositoryCall { sessions.authorized { api.me() }.account }
      if (account?.id != viewer || account.needsConsent) return@withLock
    }
    val current = repositoryCall {
      val items = mutableListOf<SavedTournament>()
      var cursor: String? = null
      do {
        val page = sessions.authorized { api.subscriptions(cursor) }
        items += page.items.map { SavedTournament(it.id, it.title, it.hasLiveVideo) }
        cursor = page.nextCursor
      } while (cursor != null)
      items.distinctBy { it.id }
    }
    val old = observe(viewer).first()
    if (background && !alerts.scheduled(viewer)) return@withLock
    if (!background && old.alerts && alerts.allowed()) alerts.enable(viewer)
    update(viewer) { it.copy(subscriptions = current) }
    val live = current.filter { it.live }.mapTo(mutableSetOf()) { it.id }
    old.subscriptions.filter { it.live && it.id !in live }
      .forEach { alerts.dismiss(it.id) }
    old.started(current).forEach { alerts.notify(viewer, it) }
    if (!background) syncFavorites(viewer)
  }
}
