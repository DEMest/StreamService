package ru.ligalive.android.ui.broadcast

import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.*
import ru.ligalive.android.domain.model.BroadcastMat
import ru.ligalive.android.ui.Playback
import ru.ligalive.android.ui.rememberPlayback

internal fun playbackTargets(state: BroadcastState, grid: Boolean, visible: List<Int>): List<BroadcastMat> {
  if (!grid) return listOfNotNull(state.selected?.takeIf { it.video != null })
  val mats = state.broadcast?.mats.orEmpty()
  return visible.mapNotNull { mats.getOrNull(it) }.filter { it.video != null }.take(4)
}

// Квадрант задаёт область вывода, а не отдельный источник видео.
internal fun playbackSources(targets: List<BroadcastMat>) =
  targets.groupBy { requireNotNull(it.video).hlsUrl }

// Один владелец плееров на сетку, развёрнутый ковёр и ленту. Вид меняется,
// а выбранный Media3 и его буфер остаются до выхода из эфира.
@Composable
internal fun rememberBroadcastPlayers(
  state: BroadcastState, grid: LazyGridState, showGrid: Boolean, active: Boolean
): Map<Int, Playback> {
  val visible by remember(grid) {
    derivedStateOf {
      val layout = grid.layoutInfo
      layout.visibleItemsInfo.sortedByDescending {
        minOf(it.offset.y + it.size.height, layout.viewportEndOffset) - maxOf(it.offset.y, layout.viewportStartOffset)
      }.map { it.index }
    }
  }
  val players = mutableMapOf<Int, Playback>()
  if (active) {
    val targets = playbackTargets(state, showGrid, if (showGrid) visible else emptyList())
    for ((url, mats) in playbackSources(targets)) {
      key(state.broadcast?.eventId, url) {
        val playback = rememberPlayback(requireNotNull(mats.first().video), live = true, preview = showGrid)
        mats.forEach { players[it.number] = playback }
      }
    }
  }
  SideEffect {
    val audible = if (state.muted) null else players[state.number]
    players.values.forEach { if (it !== audible) it.setSound(false) }
    audible?.setSound(true)
  }
  return players
}
