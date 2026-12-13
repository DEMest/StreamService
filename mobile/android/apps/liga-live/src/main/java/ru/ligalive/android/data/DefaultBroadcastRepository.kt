package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BroadcastRepository

class DefaultBroadcastRepository @Inject constructor(
  private val api: Api, private val sessions: SessionManager
) : BroadcastRepository {
  override suspend fun live(eventId: String?): Broadcast? = repositoryCall {
    val id = eventId ?: sessions.authorized { api.liveEvents() }.items.firstOrNull()?.id ?: return@repositoryCall null
    val event = sessions.authorized { api.event(id) }
    if (!event.isLive) return@repositoryCall null
    val queue = mutableMapOf<Int, MutableList<ScheduledBout>>()
    var cursor: String? = null
    // API сначала отдаёт текущие схватки, затем расписание с вкраплениями архива.
    do {
      val page = sessions.authorized { api.eventBouts(id, cursor) }
      for (row in page.items) {
        val number = row.venueNumber ?: continue
        if (row.status == "finished") continue
        val bout = row.copy(eventId = id, title = event.title, sport = event.sport, partner = event.partner).toDomain()
        queue.getOrPut(number) { mutableListOf() }.add(ScheduledBout(bout, row.scheduledAt.instant()))
      }
      cursor = page.nextCursor
    } while (cursor != null && event.venues.any { mat ->
      queue[mat.number].orEmpty().count { it.bout.status == BoutStatus.Waiting } < 2
    })
    Broadcast(id, event.venues.map { mat ->
      val rows = queue[mat.number].orEmpty()
      BroadcastMat(mat.number, mat.hlsUrl?.let { Video(it, mat.quad) },
        rows.firstOrNull { it.bout.status == BoutStatus.Live }?.bout,
        rows.filter { it.bout.status == BoutStatus.Waiting }.take(2))
    })
  }
}
