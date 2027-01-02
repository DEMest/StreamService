package ru.ligalive.android.domain.feed

import kotlinx.coroutines.flow.flow
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.FeedRepository

sealed interface FeedUpdate {
  data class Bouts(val page: Page<Bout>) : FeedUpdate
  data class FiltersAvailable(val options: Options) : FeedUpdate
}

class LoadFeed(private val repository: FeedRepository) {
  operator fun invoke(filters: Filters, cursor: String?) = flow {
    val result = repository.page(filters, cursor)
    emit(FeedUpdate.Bouts(result.page))
    if (cursor == null) emit(FeedUpdate.FiltersAvailable(result.localOptions ?: repository.options()))
  }
}
