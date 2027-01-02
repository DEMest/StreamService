package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.SiteLink
import ru.ligalive.android.data.dto.toDomain

internal class LinkedContent @Inject constructor(
  private val api: Api, private val sessions: SessionManager
) {
  suspend fun bout(event: String, id: String) = repositoryCall {
    val detail = sessions.authorized { api.event(event) }
    require(detail.id == event)
    val rows = sessions.authorized { api.linkedBout(event, id) }
    val row = requireNotNull(rows.items.singleOrNull { it.id == id })
    row.copy(eventId = event, title = detail.title, sport = detail.sport, partner = detail.partner).toDomain()
  }

  suspend fun stream(link: SiteLink.Stream) = repositoryCall {
    sessions.authorized { api.stream(link.org, link.stream) }
  }
}
