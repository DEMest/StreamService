package ru.ligalive.android.data.dto

import kotlinx.serialization.Serializable

@Serializable
data class CatalogPageDto(
  val items: List<TournamentDto>, val nextCursor: String? = null, val coverage: CoverageDto? = null
)

@Serializable
data class CoverageDto(val unavailable: List<String> = emptyList(), val partial: Boolean = false)

@Serializable
data class TournamentDto(
  val id: String, val title: String, val sport: String, val startsOn: String, val endsOn: String,
  val datesPending: Boolean = false, val plannedStartTime: String? = null, val plannedEndTime: String? = null,
  val timeZone: String? = null, val city: String? = null, val address: String? = null, val level: String,
  val venues: List<MatDto>, val partner: PartnerDto? = null, val catalog: CatalogDto
)

@Serializable
data class CatalogDto(
  val source: String, val marker: String, val country: String? = null,
  val disciplines: List<String>, val ageGroups: List<String>, val participantCount: Int? = null,
  val liveCount: Int, val recordingCount: Int, val boutCount: Int, val finishedCount: Int,
  val scheduleUrl: String? = null, val resultsUrl: String? = null, val officialUrl: String? = null,
  val categories: List<CategoryDto> = emptyList(), val unavailable: Boolean = false
)

@Serializable
data class CategoryDto(val id: String, val label: String)

@Serializable
data class ProtocolDto(val matches: List<MatchDto> = emptyList(), val standings: List<StandingDto> = emptyList())

@Serializable
data class MatchDto(
  val mat: String? = null, val round: String? = null, val scheduledAt: String? = null,
  val weightClass: String? = null, val red: AthleteDto? = null, val blue: AthleteDto? = null,
  val redScore: Int? = null, val blueScore: Int? = null
)

@Serializable
data class StandingDto(val place: Int, val athlete: AthleteDto, val weightClass: String? = null)

@Serializable
data class SubscriptionDto(val subscribed: Boolean)

@Serializable
data class SubscriptionEventDto(val id: String, val title: String, val hasLiveVideo: Boolean = false)

@Serializable
class FavoriteChangesDto(val viewer: String, val add: List<String>, val remove: List<String>)

@Serializable
class FavoriteEventDto(val id: String, val title: String? = null)

@Serializable
class EventFavoritesDto(val viewer: String, val items: List<FavoriteEventDto>)
