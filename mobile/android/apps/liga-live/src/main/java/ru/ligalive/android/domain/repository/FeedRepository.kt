package ru.ligalive.android.domain.repository

import kotlinx.coroutines.flow.Flow
import ru.ligalive.android.domain.model.*

interface FeedRepository {
  suspend fun options(): Options
  suspend fun page(filters: Filters, cursor: String?): FeedPage
  suspend fun like(bout: Bout): Like
  fun scores(eventId: String): Flow<BoutUpdate>
}
