package ru.ligalive.android.domain.model

data class Bout(
  val id: String,
  val eventId: String,
  val title: String,
  val sport: String,
  val status: BoutStatus,
  val weightClass: String? = null,
  val partner: Partner? = null,
  val redAthlete: Athlete? = null,
  val blueAthlete: Athlete? = null,
  val score: Score,
  val revision: Long,
  val like: Like,
  val live: Video? = null,
  val recording: Video? = null,
  val venueNumber: Int? = null,
  val thumbnailUrl: String? = null,
  val archive: Archive? = null
) {
  val video: Video? get() = when (status) {
    BoutStatus.Live -> live
    BoutStatus.Finished -> recording
    BoutStatus.Waiting -> null
  }

  fun update(update: BoutUpdate): Bout {
    if (id != update.id || update.revision <= revision) return this
    return copy(score = update.score, status = update.status, revision = update.revision)
  }
}
