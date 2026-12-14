package ru.ligalive.android.domain.feed

import ru.ligalive.android.domain.repository.FeedRepository

class ObserveScores(private val repository: FeedRepository) {
  operator fun invoke(eventId: String) = repository.scores(eventId)
}
