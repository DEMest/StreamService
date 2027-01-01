package ru.ligalive.android.domain.model

sealed interface Discussion {
  val event: String
  data class Chat(override val event: String, val org: String, val stream: String) : Discussion
  data class Comments(override val event: String, val bout: String) : Discussion
}

private val livePath = Regex("""(?:https://[^/]+)?/api/v1/public/orgs/([^/?#]+)(?:/streams/([^/?#]+))?/live/hls/master\.m3u8""")

fun chatFor(event: String, video: Video?): Discussion.Chat? {
  val path = livePath.matchEntire(video?.hlsUrl ?: return null) ?: return null
  return Discussion.Chat(event, path.groupValues[1], path.groupValues[2])
}

fun Bout.discussion(): Discussion? = when (status) {
  BoutStatus.Live -> chatFor(eventId, live)
  BoutStatus.Finished -> recording?.let { Discussion.Comments(eventId, id) }
  BoutStatus.Waiting -> null
}

data class Message(val id: String, val author: String, val text: String, val time: Long, val mine: Boolean = false)
