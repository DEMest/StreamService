package ru.ligalive.android.domain

import kotlinx.serialization.Serializable

@Serializable data class Account(
  val needsConsent: Boolean, val consentVersion: String, val needsContextSelection: Boolean
)
@Serializable data class Session(
  val account: Account? = null, val orgId: String? = null,
  val accessToken: String? = null, val refreshToken: String? = null
)
@Serializable data class Profile(val displayName: String, val email: String, val avatarUrl: String? = null)
@Serializable data class Athlete(
  val firstName: String, val lastName: String, val school: String? = null, val photoUrl: String? = null
)
@Serializable data class Video(val hlsUrl: String, val quad: Int? = null)
@Serializable data class Partner(val text: String, val logoUrl: String)
@Serializable data class Like(val liked: Boolean, val likeCount: Int)
@Serializable data class Bout(
  val id: String, val eventId: String, val title: String, val sport: String,
  val status: String, val weightClass: String? = null, val partner: Partner? = null,
  val redAthlete: Athlete? = null, val blueAthlete: Athlete? = null,
  val redScore: Int, val blueScore: Int, val revision: Long,
  val liked: Boolean, val likeCount: Int,
  val hlsUrl: String? = null, val quad: Int? = null, val recording: Video? = null
) {
  val video get() = when (status) {
    "live" -> hlsUrl?.let { Video(it, quad) }
    "finished" -> recording
    else -> null
  }

  fun update(s: Score) = if (id != s.id || s.revision <= revision) this else
    copy(redScore = s.redScore, blueScore = s.blueScore, status = s.status, revision = s.revision)
}
@Serializable data class Score(
  val id: String, val revision: Long, val redScore: Int, val blueScore: Int, val status: String
)
@Serializable data class Page<T>(val items: List<T>, val nextCursor: String? = null)
@Serializable data class Options(
  val sports: List<String> = emptyList(), val regionCodes: List<String> = emptyList(),
  val birthYears: List<Int> = emptyList()
)
data class Filters(
  val q: String = "", val sports: Set<String> = emptySet(),
  val regions: Set<String> = emptySet(), val years: Set<Int> = emptySet()
)

interface Repository {
  suspend fun restore(): Account?
  suspend fun login(email: String, password: String): Account
  suspend fun register(email: String, password: String, name: String)
  suspend fun accept(version: String): Account
  suspend fun logout()
  suspend fun profile(): Profile
  suspend fun options(): Options
  suspend fun page(filters: Filters, cursor: String?): Page<Bout>
  suspend fun like(bout: Bout): Like
  fun scores(eventId: String): kotlinx.coroutines.flow.Flow<Score>
}
