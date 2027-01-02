package ru.ligalive.android.data.dto

import kotlinx.serialization.Serializable

@Serializable
data class AthleteDto(
  val firstName: String, val lastName: String, val school: String? = null, val photoUrl: String? = null,
  val birthYear: Int? = null
)

@Serializable
data class VideoDto(val hlsUrl: String, val quad: Int? = null)

@Serializable
data class PartnerDto(val text: String, val logoUrl: String, val link: String? = null)

@Serializable
data class LikeDto(val liked: Boolean, val likeCount: Int)

@Serializable
data class BoutDto(
  val id: String, val eventId: String? = null, val title: String? = null, val sport: String? = null,
  val venueNumber: Int? = null, val thumbnailUrl: String? = null,
  val startedAt: String? = null, val endedAt: String? = null, val winner: String? = null,
  val status: String, val weightClass: String? = null, val partner: PartnerDto? = null,
  val redAthlete: AthleteDto? = null, val blueAthlete: AthleteDto? = null,
  val redScore: Int, val blueScore: Int, val revision: Long,
  val liked: Boolean, val likeCount: Int,
  val hlsUrl: String? = null, val quad: Int? = null, val recording: VideoDto? = null,
  val scheduledAt: String? = null, val stage: String? = null,
  val redLabel: String? = null, val blueLabel: String? = null
)

@Serializable
data class ScoreDto(
  val id: String, val revision: Long, val redScore: Int, val blueScore: Int, val status: String,
  val clock: ClockDto? = null
)

@Serializable
data class PageDto<T>(val items: List<T>, val nextCursor: String? = null)

@Serializable
data class OptionsDto(
  val sports: List<String> = emptyList(), val regionCodes: List<String> = emptyList(),
  val birthYears: List<Int> = emptyList()
)

@Serializable
data class HighlightDto(val points: Int, val startsAt: String, val endsAt: String)

@Serializable
data class HighlightsDto(val recordingAvailable: Boolean, val highlights: List<HighlightDto>)

@Serializable
data class FeedEventDto(val id: String, val title: String, val sport: String,
  val regionCode: String? = null, val isLive: Boolean, val partner: PartnerDto? = null)
