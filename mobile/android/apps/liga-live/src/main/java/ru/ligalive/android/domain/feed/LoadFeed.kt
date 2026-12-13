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
    emit(FeedUpdate.Bouts(repository.page(filters, cursor)))
    if (cursor == null) emit(FeedUpdate.FiltersAvailable(repository.options()))
  }
}
