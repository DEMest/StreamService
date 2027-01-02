package ru.ligalive.android.data.dto

import java.time.Instant
import java.time.format.DateTimeParseException
import ru.ligalive.android.domain.model.*

internal fun AccountDto.toDomain() = Account(needsConsent, consentVersion, id = id)
internal fun ProfileDto.toDomain() = Profile(displayName, email, avatarUrl, publicId)
internal fun OptionsDto.toDomain() = Options(sports, regionCodes, birthYears)
internal fun LikeDto.toDomain() = Like(liked, likeCount)
internal fun ScoreDto.toDomain() = BoutUpdate(id, revision, Score(redScore, blueScore), status.toBoutStatus(),
  clock?.let { PeriodClock(it.period, it.remainingMs, it.running, System.nanoTime() / 1_000_000) })

private fun String.toBoutStatus() = when (this) {
  "live" -> BoutStatus.Live
  "finished" -> BoutStatus.Finished
  else -> BoutStatus.Waiting
}

private fun VideoDto.toDomain() = Video(hlsUrl, quad)
private fun AthleteDto?.toDomain(label: String?) = when {
  this != null -> Athlete(firstName, lastName, school, photoUrl)
  !label.isNullOrBlank() -> Athlete("", label)
  else -> null
}

internal fun String?.instant(): Instant? = try {
  this?.let { Instant.parse(it) }
} catch (_: DateTimeParseException) {
  null
}

internal fun HighlightsDto.toDomain(archive: Archive?): List<Highlight> {
  if (!recordingAvailable || archive == null) return emptyList()
  return highlights.mapNotNull {
    val from = it.startsAt.instant() ?: return@mapNotNull null
    val until = it.endsAt.instant() ?: return@mapNotNull null
    archive.highlight(it.points, from, until)
  }.take(6)
}

// В ответе ленты одного турнира общие поля приходят из его шапки.
internal fun BoutDto.toDomain(event: Bout? = null) = Bout(
  id = id, eventId = requireNotNull(eventId ?: event?.eventId),
  title = requireNotNull(title ?: event?.title), sport = requireNotNull(sport ?: event?.sport),
  status = status.toBoutStatus(), weightClass = weightClass, venueNumber = venueNumber, thumbnailUrl = thumbnailUrl,
  archive = if (status == "finished") Archive(startedAt.instant(), endedAt.instant(), when (winner) {
    "red" -> Corner.Red
    "blue" -> Corner.Blue
    else -> null
  }) else null,
  partner = partner?.let { Partner(it.text, it.logoUrl, it.link) } ?: event?.partner,
  redAthlete = redAthlete.toDomain(redLabel), blueAthlete = blueAthlete.toDomain(blueLabel), stage = stage,
  score = Score(redScore, blueScore), revision = revision, like = Like(liked, likeCount),
  live = hlsUrl?.let { Video(it, quad) }, recording = recording?.toDomain()
)

internal fun PageDto<BoutDto>.toDomain() = Page(items.map { it.toDomain() }, nextCursor)
