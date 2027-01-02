package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.FeedRepository

class DefaultFeedRepository @Inject constructor(
  private val api: Api, private val sessions: SessionManager
) : FeedRepository {
  override suspend fun options() = repositoryCall {
    optionalEndpoint { sessions.authorized { api.options() } }?.toDomain()
      ?: Options(filtersAvailable = false)
  }

  override suspend fun page(filters: Filters, cursor: String?) = repositoryCall {
    val page = optionalEndpoint {
      sessions.authorized {
        api.page(filters.query.trim().ifEmpty { null }, filters.sports.toList(),
          filters.regions.toList(), filters.years.toList(), cursor)
      }
    }
    if (page != null) return@repositoryCall FeedPage(page.toDomain())
    // Не обходим весь каталог и не смешиваем курсоры двух разных API.
    if (cursor != null) return@repositoryCall FeedPage(Page(emptyList()))
    val events = listOf("live", "archive").flatMap { mode ->
      sessions.authorized { api.feedEvents(mode) }.items
    }.distinctBy { it.id }
    val groups = events.mapNotNull { event ->
      try {
        event to sessions.authorized { api.eventBouts(event.id, null) }.items
      } catch (e: retrofit2.HttpException) {
        if (e.code() != 404) throw e
        null // Турнир сняли с публикации после получения списка.
      }
    }
    recentFeed(groups, filters)
  }

  override suspend fun like(bout: Bout) = repositoryCall {
    sessions.authorized {
      if (bout.like.liked) api.unlike(bout.eventId, bout.id) else api.like(bout.eventId, bout.id)
    }.toDomain()
  }

  override fun scores(eventId: String) = api.observeScores(eventId)
}
