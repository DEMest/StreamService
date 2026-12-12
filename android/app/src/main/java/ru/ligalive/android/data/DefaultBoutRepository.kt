package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BoutRepository

class DefaultBoutRepository @Inject constructor(
  private val api: Api,
  private val sessions: SessionManager
) : BoutRepository {
  override suspend fun highlights(bout: Bout): List<Highlight> = repositoryCall {
    api.highlights(bout.eventId, bout.id).toDomain(bout.archive)
  }

  override suspend fun currentOnMat(bout: Bout): Bout? {
    val number = bout.venueNumber ?: return null
    return repositoryCall {
      // В ленте ковра первой всегда идёт текущая схватка, даже если её нет в фильтрах зрителя.
      sessions.authorized { api.matBouts(bout.eventId, number) }.items.firstOrNull()
        ?.toDomain(bout)?.takeIf { it.status == BoutStatus.Live && it.venueNumber == number &&
          it.eventId == bout.eventId && it.id != bout.id }
    }
  }
}
