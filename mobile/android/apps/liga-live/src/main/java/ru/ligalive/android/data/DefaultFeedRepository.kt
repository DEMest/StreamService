package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.FeedRepository

class DefaultFeedRepository @Inject constructor(
  private val api: Api, private val sessions: SessionManager
) : FeedRepository {
  override suspend fun options() = repositoryCall {
    sessions.authorized { api.options() }.toDomain()
  }

  override suspend fun page(filters: Filters, cursor: String?) = repositoryCall {
    sessions.authorized {
      api.page(filters.query.trim().ifEmpty { null }, filters.sports.toList(),
        filters.regions.toList(), filters.years.toList(), cursor)
    }.toDomain()
  }

  override suspend fun like(bout: Bout) = repositoryCall {
    sessions.authorized {
      if (bout.like.liked) api.unlike(bout.eventId, bout.id) else api.like(bout.eventId, bout.id)
    }.toDomain()
  }

  override fun scores(eventId: String) = api.observeScores(eventId)
}
