package ru.ligalive.android.domain.model

import java.time.Duration
import java.time.Instant

enum class Corner { Red, Blue }

data class Highlight(val points: Int, val offsetMs: Long)

data class Archive(
  val start: Instant?,
  val end: Instant?,
  val winner: Corner?
) {
  val durationMs: Long? get() = if (start != null && end != null && end.isAfter(start))
    Duration.between(start, end).toMillis() else null

  fun highlight(points: Int, from: Instant, until: Instant): Highlight? {
    val origin = start ?: return null
    if (points <= 0 || !until.isAfter(from) || from.isBefore(origin)) return null
    if (end != null && !from.isBefore(end)) return null
    return Highlight(points, Duration.between(origin, from).toMillis())
  }
}
