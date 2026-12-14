package ru.ligalive.android.domain.bout

import kotlinx.coroutines.*
import kotlinx.coroutines.flow.flow
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BoutRepository

class ObserveCurrentMat(private val repository: BoutRepository) {
  fun supports(bout: Bout) = bout.status == BoutStatus.Finished && bout.venueNumber != null

  operator fun invoke(bout: Bout) = flow {
    if (!supports(bout)) return@flow
    while (currentCoroutineContext().isActive) {
      val live = try {
        repository.currentOnMat(bout)
      } catch (_: RepositoryException) {
        null
      }
      emit(live?.takeIf {
        it.status == BoutStatus.Live && it.venueNumber == bout.venueNumber &&
          it.eventId == bout.eventId && it.id != bout.id
      })
      delay(15_000)
    }
  }
}
