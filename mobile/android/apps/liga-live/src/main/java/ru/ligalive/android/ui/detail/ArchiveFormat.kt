package ru.ligalive.android.ui.detail

import java.util.Locale
import ru.ligalive.android.domain.model.*

internal fun Long.clock(): String {
  val totalSeconds = this / 1000
  return String.format(Locale.ROOT, "%02d:%02d", totalSeconds / 60, totalSeconds % 60)
}

internal fun Bout.winnerName() = when (archive?.winner) {
  Corner.Red -> redAthlete?.lastName
  Corner.Blue -> blueAthlete?.lastName
  null -> null
}
