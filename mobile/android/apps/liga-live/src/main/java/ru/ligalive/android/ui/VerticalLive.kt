package ru.ligalive.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import kotlin.math.abs
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.model.BoutStatus

// Не забираем у LazyColumn прокрутку вверх, а у карточки — короткое нажатие.
internal fun Modifier.verticalSwipe(down: Boolean, action: () -> Unit) = pointerInput(down) {
  val threshold = Dimens.verticalSwipe.toPx()
  awaitEachGesture {
    val start = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
    var captured = false
    while (true) {
      val change = awaitPointerEvent(PointerEventPass.Initial).changes.singleOrNull() ?: break
      if (change.id != start.id || change.isConsumed) break
      val delta = change.position - start.position
      val distance = if (down) delta.y else -delta.y
      if (!captured) {
        if (delta.getDistance() < viewConfiguration.touchSlop) {
          if (!change.pressed) break
          continue
        }
        if (distance <= abs(delta.x)) break
        captured = true
      }
      change.consume()
      if (!change.pressed) {
        if (distance >= threshold) action()
        break
      }
    }
  }
}

@Composable
internal fun VerticalLive(bout: Bout?, modifier: Modifier = Modifier, close: () -> Unit) {
  val latestClose by rememberUpdatedState(close)
  val video = bout?.takeIf { it.status == BoutStatus.Live }?.video
  val playback = video?.let { rememberPlayback(it, true) }
  LaunchedEffect(playback) {
    if (playback?.muted == true) playback.toggleMute()
  }
  Box(modifier.fillMaxSize().clip(LigaShapes.video).background(Ink)
    .verticalSwipe(down = false) { latestClose() }, contentAlignment = Alignment.Center) {
    if (video != null && playback != null && playback.failure == null) {
      PlayerBox(video, playback, true, {}, controls = false)
    }
    if (playback == null || !playback.ready || playback.failure != null) {
      VideoPlaceholder(stringResource(if (playback?.failure == null) R.string.waiting_stream else R.string.video_unavailable))
    }
  }
}
