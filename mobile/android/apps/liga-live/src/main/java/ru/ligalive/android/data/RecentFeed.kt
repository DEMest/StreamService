package ru.ligalive.android.data

import retrofit2.HttpException
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*

// Только для фиксированных маршрутов, которых ещё нет на старом сервере.
// У объектов с идентификатором 404 означает отсутствие самого объекта.
internal suspend fun <T : Any> optionalEndpoint(request: suspend () -> T): T? = try {
  request()
} catch (e: HttpException) {
  if (e.code() != 404) throw e
  null
}

internal fun recentFeed(groups: List<Pair<FeedEventDto, List<BoutDto>>>, filters: Filters): FeedPage {
  val query = filters.query.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
  val sports = sortedSetOf<String>()
  val regions = sortedSetOf<String>()
  val years = sortedSetOf<Int>()
  val bouts = groups.flatMap { (event, rows) ->
    rows.mapNotNull { row ->
      if (row.status != "finished" && (row.status != "live" || !event.isLive)) return@mapNotNull null
      sports.add(event.sport)
      event.regionCode?.let(regions::add)
      val people = listOfNotNull(row.redAthlete, row.blueAthlete)
      val ages = people.mapNotNull { it.birthYear }
      years.addAll(ages)
      if (filters.sports.isNotEmpty() && event.sport !in filters.sports ||
        filters.regions.isNotEmpty() && event.regionCode !in filters.regions ||
        filters.years.isNotEmpty() && ages.none { it in filters.years }) return@mapNotNull null
      val text = (listOfNotNull(event.title, event.sport, row.weightClass, row.redLabel, row.blueLabel) +
        people.flatMap { listOfNotNull(it.lastName, it.firstName, it.school) }).joinToString(" ")
      if (!query.all { text.contains(it, ignoreCase = true) }) return@mapNotNull null
      row.copy(eventId = event.id, title = event.title, sport = event.sport, partner = event.partner).toDomain()
    }
  }.distinctBy { it.id }.sortedByDescending { it.status == BoutStatus.Live }
  return FeedPage(Page(bouts), Options(sports.toList(), regions.toList(), years.toList().asReversed(), limited = true))
}
