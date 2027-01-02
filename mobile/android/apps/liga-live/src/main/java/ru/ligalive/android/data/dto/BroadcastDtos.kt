package ru.ligalive.android.data.dto

import kotlinx.serialization.Serializable

@Serializable
data class EventIdDto(val id: String)

@Serializable
data class LiveEventDto(
  val id: String, val isLive: Boolean, val title: String, val sport: String, val venues: List<MatDto>,
  val partner: PartnerDto? = null
)

@Serializable
data class MatDto(val number: Int, val hlsUrl: String? = null, val quad: Int? = null, val name: String? = null)

@Serializable
data class ClockDto(val period: Int, val remainingMs: Long, val running: Boolean)

@Serializable
data class CurrentScoresDto(val items: List<ScoreDto>, val serverTime: Long)

@Serializable
class StreamLinkDto(val hlsUrl: String, val feedMode: String)
