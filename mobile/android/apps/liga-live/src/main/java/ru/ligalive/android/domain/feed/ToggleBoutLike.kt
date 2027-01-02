package ru.ligalive.android.domain.feed

import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.repository.FeedRepository

class ToggleBoutLike(private val repository: FeedRepository) {
  suspend operator fun invoke(bout: Bout) = repository.like(bout)
}
