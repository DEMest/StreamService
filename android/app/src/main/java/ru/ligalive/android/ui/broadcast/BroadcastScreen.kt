package ru.ligalive.android.ui.broadcast

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

internal val MatSurface = Color(0xFF2A2E38)
internal val MatShape = RoundedCornerShape(16.dp)

@Composable
internal fun BroadcastScreen(
  hidden: Boolean, pip: Boolean, gridRequest: Int, fullscreen: (Boolean) -> Unit, card: (Bout) -> Unit,
  vm: BroadcastViewModel = hiltViewModel()
) {
  val current by vm.ui.collectAsStateWithLifecycle()
  val state = rememberPipSource(pip, current)
  val owner = LocalLifecycleOwner.current
  val grid = rememberLazyGridState()
  var handled by rememberSaveable { mutableIntStateOf(gridRequest) }
  LaunchedEffect(gridRequest) {
    if (handled != gridRequest) vm.grid()
    handled = gridRequest
  }
  LaunchedEffect(owner, vm) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { vm.observe() }
  }
  BackHandler(state.expanded || hidden) { if (hidden) fullscreen(false) else vm.grid() }
  val mat = state.selected
  LaunchedEffect(state.broadcast?.eventId) {
    val index = state.broadcast?.mats?.indexOfFirst { it.number == state.number } ?: -1
    if (index >= 4 && !state.expanded) grid.scrollToItem(index)
  }
  LaunchedEffect(mat?.video, state.expanded) {
    if (!state.expanded || mat?.video == null) fullscreen(false)
  }
  Column(Modifier.fillMaxSize().padding(horizontal = if (hidden) 0.dp else 16.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp)) {
    if (!hidden) {
      Text(if (state.expanded) "Ковёр ${state.number}" else "Эфир", Modifier.padding(vertical = 12.dp),
        fontWeight = Bold, fontSize = 28.sp)
      if (state.failed) Hint("Не удалось обновить эфир", vm::retry)
    }
    when {
      state.loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
      mat == null -> if (!state.failed) Text("Сейчас нет прямых эфиров", color = Gray)
      state.expanded -> ExpandedMat(state, mat, hidden, fullscreen, vm::sound, vm::grid, vm::open, card)
      else -> {
        MatGrid(state, grid, vm::open, vm::sound, Modifier.weight(1f))
        ScorePanel(mat, !state.muted && mat.video != null)
      }
    }
  }
}

@Composable
private fun MatGrid(state: BroadcastState, grid: LazyGridState, open: (Int) -> Unit,
  sound: (Int) -> Unit, modifier: Modifier) {
  val mats = state.broadcast?.mats.orEmpty()
  val visible by remember(grid) {
    derivedStateOf {
      val layout = grid.layoutInfo
      layout.visibleItemsInfo.sortedByDescending {
        minOf(it.offset.y + it.size.height, layout.viewportEndOffset) - maxOf(it.offset.y, layout.viewportStartOffset)
      }.take(4).map { it.index }.toSet()
    }
  }
  BoxWithConstraints(modifier.fillMaxWidth()) {
    val height = ((maxHeight - 8.dp) / 2).coerceAtLeast(132.dp)
    LazyVerticalGrid(GridCells.Fixed(2), state = grid, verticalArrangement = Arrangement.spacedBy(8.dp),
      horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      itemsIndexed(mats, key = { _, mat -> mat.number }) { index, mat ->
        val active = state.number == mat.number
        val audible = active && !state.muted && mat.video != null
        Box(Modifier.height(height).clip(MatShape).background(MatSurface)
          .border(if (active) 2.dp else 1.dp, if (active) Gold else Color(0xFF2E323C), MatShape)
          .clickable { open(mat.number) }) {
          if (mat.video != null && index in visible) {
            val playback = rememberPlayback(mat.video, true, preview = true)
            LaunchedEffect(playback, audible) { if (playback.muted == audible) playback.toggleMute() }
            if (playback.failure == null) PlayerBox(mat.video, playback, false, {}, controls = false)
            else NoVideo(mat)
          } else if (mat.video == null) NoVideo(mat)
          Text("Ковёр ${mat.number}", Modifier.padding(10.dp), color = if (active) Gold else Color.White,
            fontWeight = Bold, fontSize = 12.sp)
          IconButton({ sound(mat.number) }, Modifier.align(Alignment.TopEnd), enabled = mat.video != null) {
            Glyph(if (audible) "volume" else "mute", if (audible) "Выключить звук" else "Включить звук", size = 20)
          }
          mat.current?.let {
            Text("${it.redAthlete?.lastName.orEmpty()} ${it.score.red}:${it.score.blue} ${it.blueAthlete?.lastName.orEmpty()}",
              Modifier.align(Alignment.BottomStart).padding(10.dp), fontSize = 11.sp,
              fontWeight = Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
          }
        }
      }
    }
  }
}

@Composable
internal fun NoVideo(mat: BroadcastMat) {
  Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
    mat.current?.score?.let { Text("${it.red} : ${it.blue}", fontWeight = Bold) }
    Text(if (mat.current == null) "Ожидание эфира" else "нет видео · табло", fontSize = 11.sp, color = Gray)
  }
}
