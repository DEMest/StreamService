package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.domain.repository.TournamentRepository
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*

internal fun TournamentDto.toDomain() = with(catalog) {
  Tournament(id, title, disciplines.joinToString().ifBlank { sport }, marker,
    startsOn.takeUnless { datesPending }, endsOn.takeUnless { datesPending },
    listOfNotNull(plannedStartTime, plannedEndTime).joinToString("–"), timeZone,
    listOfNotNull(city, country).distinct().joinToString(), address, level, ageGroups.joinToString(),
    participantCount, liveCount, recordingCount, boutCount,
    venues.map { Tournament.Mat(it.number, it.name, it.hlsUrl != null) }, source, finishedCount,
    categories.associate { it.id to it.label },
    listOf("Расписание" to scheduleUrl, "Результаты" to resultsUrl, "Сайт турнира" to officialUrl)
      .mapNotNull { (label, url) -> url?.takeIf { it.startsWith("https://") }?.let { label to it } }.toMap(),
    unavailable, partner?.let { Partner(it.text, it.logoUrl, it.link) })
}

class DefaultTournamentRepository @Inject constructor(private val api: Api, private val sessions: SessionManager) : TournamentRepository {
  override suspend fun list(filters: Map<String, String>, cursor: String?) = repositoryCall {
    val page = sessions.authorized { api.catalog(filters, cursor) }
    TournamentPage(page.items.map { it.toDomain() }, page.nextCursor,
      page.coverage?.let { it.partial || it.unavailable.isNotEmpty() } == true)
  }

  override suspend fun detail(id: String) = repositoryCall { sessions.authorized { api.tournament(id) }.toDomain() }

  override suspend fun rows(event: Tournament, section: String, mat: Int?, category: String?, cursor: String?) = repositoryCall {
    if (section != "recordings" && (!event.local || event.categories.isNotEmpty())) {
      val part = if (section == "results") "standings" else section
      val protocol = sessions.authorized { api.protocol(event.id, part, category) }
      fun AthleteDto?.name() = this?.let { "$lastName $firstName".trim() } ?: "—"
      Page(protocol.matches.map {
        val label = listOfNotNull(it.mat?.let { number -> "Ковёр $number" }, it.weightClass, it.round).joinToString(" · ")
        val score = if (it.redScore != null && it.blueScore != null) "${it.redScore} : ${it.blueScore}" else "—"
        TournamentRow(time = it.scheduledAt.instant(), label = label,
          result = "${it.red.name()}  $score  ${it.blue.name()}")
      } + protocol.standings.map {
        TournamentRow(label = it.weightClass.orEmpty(), result = "${it.place}. ${it.athlete.name()}")
      })
    } else {
      val page = sessions.authorized { api.section(event.id, section, mat, cursor) }
      Page(page.items.map {
        val bout = it.copy(eventId = event.id, title = event.title, sport = event.sport).toDomain()
        TournamentRow(bout.copy(partner = bout.partner ?: event.partner), it.scheduledAt.instant())
      }, page.nextCursor)
    }
  }
}
