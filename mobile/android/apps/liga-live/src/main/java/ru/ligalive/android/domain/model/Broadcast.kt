package ru.ligalive.android.domain.model

import java.time.Instant

data class PeriodClock(
  val period: Int, val remainingMs: Long, val running: Boolean, val receivedMs: Long
) {
  fun seconds(nowMs: Long): Long {
    val elapsed = if (running) (nowMs - receivedMs).coerceAtLeast(0) else 0
    return ((remainingMs - elapsed).coerceAtLeast(0) + 999) / 1000
  }
}

data class ScheduledBout(val bout: Bout, val time: Instant?)

data class BroadcastMat(
  val number: Int, val video: Video?, val current: Bout?, val upcoming: List<ScheduledBout>,
  val clock: PeriodClock? = null
) {
  fun applyScore(update: BoutUpdate): BroadcastMat {
    val bout = current ?: return this
    if (update.id != bout.id || update.revision < bout.revision) return this
    return copy(current = bout.update(update).takeIf { it.status == BoutStatus.Live }, clock = update.clock)
  }
}

data class Broadcast(val eventId: String, val mats: List<BroadcastMat>)
