package ru.ligalive.android.ui

import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import kotlin.math.abs

internal fun seekTarget(position: Long, duration: Long, fraction: Float): Long? {
  if (duration <= 0 || fraction in .33f.. .67f) return null
  return (position + if (fraction < .33f) -10_000 else 10_000).coerceIn(0, duration)
}

@Composable
internal fun Modifier.playerGestures(
  playback: Playback, switchMat: ((Int) -> Unit)?, tap: () -> Unit, feedback: (Boolean?) -> Unit
): Modifier {
  val switch by rememberUpdatedState(switchMat)
  val onTap by rememberUpdatedState(tap)
  val onFeedback by rememberUpdatedState(feedback)
  val taps = pointerInput(playback) {
    detectTapGestures(onTap = { onTap() }, onDoubleTap = {
      val player = playback.player
      val fraction = it.x / size.width
      val target = if (playback.live) null else seekTarget(player.currentPosition, player.duration, fraction)
      if (target == null) playback.togglePlay() else player.seekTo(target)
      onFeedback(if (target == null) null else fraction > .5f)
    })
  }
  if (switchMat == null) return taps
  return taps.pointerInput(playback) {
    var distance = 0f
    detectHorizontalDragGestures(
      onDragStart = { distance = 0f },
      onHorizontalDrag = { _, amount -> distance += amount },
      onDragEnd = {
        if (abs(distance) >= Dimens.horizontalSwipe.toPx()) switch?.invoke(if (distance < 0) 1 else -1)
      }
    )
  }
}
