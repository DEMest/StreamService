package ru.ligalive.android.domain.model

data class BoutUpdate(
  val id: String,
  val revision: Long,
  val score: Score,
  val status: BoutStatus,
  val clock: PeriodClock? = null
)
