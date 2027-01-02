package ru.ligalive.android.ui.broadcast

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextOverflow
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

@Composable
internal fun BroadcastScreen(
  state: BroadcastState, vm: BroadcastViewModel, grid: LazyGridState,
  players: Map<Int, Playback>, hidden: Boolean,
  fullscreen: (Boolean) -> Unit, card: (Bout) -> Unit
) {
  BackHandler(state.expanded || hidden) { if (hidden) fullscreen(false) else vm.grid() }
  val mat = state.selected
  LaunchedEffect(state.broadcast?.eventId) {
    val index = state.broadcast?.mats?.indexOfFirst { it.number == state.number } ?: -1
    if (index >= 4 && !state.expanded) grid.scrollToItem(index)
  }
  LaunchedEffect(mat?.video, state.expanded) {
    if (!state.expanded || mat?.video == null) fullscreen(false)
  }
  val compact = LocalConfiguration.current.screenHeightDp < 640
  Column(Modifier.fillMaxSize().padding(horizontal = if (hidden) Dimens.none else Dimens.gutter),
    verticalArrangement = Arrangement.spacedBy(if (compact) Dimens.small else Dimens.medium)) {
    if (!hidden) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(if (state.expanded) stringResource(R.string.mat_title, state.number.toString()) else stringResource(R.string.broadcast),
          Modifier.weight(1f).padding(vertical = if (compact) Dimens.tiny else Dimens.medium), fontWeight = Bold,
        fontSize = if (compact) LigaType.title else LigaType.heading, letterSpacing = LigaType.headingTracking)
        state.broadcast?.let {
          ShareButton(ru.ligalive.android.SiteLink.Live(it.eventId, state.number.takeIf { state.expanded }))
        }
      }
      if (state.failed) Hint(stringResource(R.string.broadcast_failed), vm::retry)
    }
    when {
      state.loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
      mat == null -> if (!state.failed) Text(stringResource(R.string.no_broadcasts), color = Gray)
      state.expanded -> ExpandedMat(state, mat, players[mat.number], hidden, fullscreen, vm::sound, vm::grid, vm::open, card)
      else -> BroadcastGrid(state, mat, grid, players, vm::open, vm::sound)
    }
  }
}

@Composable
internal fun BroadcastGrid(
  state: BroadcastState, mat: BroadcastMat, grid: LazyGridState, players: Map<Int, Playback>,
  open: (Int) -> Unit, sound: (Int) -> Unit
) {
  val audible = !state.muted && mat.video != null
  BoxWithConstraints(Modifier.fillMaxSize()) {
    if (maxWidth >= Dimens.wideLayout && maxWidth > maxHeight) {
      Row(horizontalArrangement = Arrangement.spacedBy(Dimens.gutter)) {
        MatGrid(state, grid, players, open, sound, Modifier.weight(1f).fillMaxHeight())
        Column(Modifier.width(Dimens.sidePanelWidth).verticalScroll(rememberScrollState())) {
          ScorePanel(mat, audible)
        }
      }
    } else {
      // Сохраняем место для двух рядов даже при увеличенном системном шрифте.
      val panelLimit = minOf(maxHeight * .4f,
        (maxHeight - Dimens.tileMinHeight * 2 - Dimens.gutter).coerceAtLeast(Dimens.buttonHeight))
      Column(verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
        MatGrid(state, grid, players, open, sound, Modifier.weight(1f).fillMaxWidth())
        Column(Modifier.heightIn(max = panelLimit).verticalScroll(rememberScrollState())) {
          ScorePanel(mat, audible, compact = panelLimit < Dimens.scorePanelHeight)
        }
      }
    }
  }
}

@Composable
internal fun MatGrid(state: BroadcastState, grid: LazyGridState, players: Map<Int, Playback>, open: (Int) -> Unit,
  sound: (Int) -> Unit, modifier: Modifier) {
  val mats = state.broadcast?.mats.orEmpty()
  BoxWithConstraints(modifier.fillMaxWidth()) {
    val height = ((maxHeight - Dimens.small) / 2).coerceAtLeast(Dimens.tileMinHeight)
    // TextureView привязан к одному декодеру. Плитки рисуют один и тот же кадр
    // из слоя GPU, без копирования пикселей через Bitmap.
    val shared = players.values.groupingBy { it }.eachCount().filterValues { it > 1 }
    val layers = shared.keys.associateWith { playback ->
      key(playback) {
        val layer = rememberGraphicsLayer()
        VideoTexture(playback.player, Modifier.matchParentSize().drawWithContent {
          layer.record { this@drawWithContent.drawContent() }
        })
        layer
      }
    }
    LazyVerticalGrid(GridCells.Fixed(2), state = grid, verticalArrangement = Arrangement.spacedBy(Dimens.small),
      horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
      items(mats, key = { it.number }) { mat ->
        val active = state.number == mat.number
        val audible = active && !state.muted && mat.video != null
        Box(Modifier.height(height).clip(LigaShapes.card).background(RaisedPanel)
          .border(if (active) Dimens.activeStroke else Dimens.stroke, if (active) Blue else Outline, LigaShapes.card)
          .clickable { open(mat.number) }) {
          val playback = players[mat.number]
          val placeholder = mat.video == null || playback?.failure != null
          if (mat.video != null && playback != null) {
            val layer = layers[playback]
            when {
              playback.failure != null -> NoVideo(mat, grid = true)
              layer != null -> SharedFrame(layer, mat.video.quad)
              else -> PlayerBox(mat.video, playback, false, {}, controls = false)
            }
          } else if (mat.video == null) NoVideo(mat, grid = true)
          Text(stringResource(R.string.mat_title, mat.number.toString()), Modifier.padding(end = Dimens.buttonHeight).padding(Dimens.compact).background(if (active) Blue else Ink.copy(alpha = .8f), LigaShapes.field)
              .padding(horizontal = Dimens.small, vertical = Dimens.tiny),
            color = Color.White, fontWeight = Bold, fontSize = LigaType.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
          IconButton({ sound(mat.number) }, Modifier.align(Alignment.TopEnd), enabled = mat.video != null) {
            Glyph(if (audible) "volume" else "mute", stringResource(if (audible) R.string.mute else R.string.unmute),
              tint = if (placeholder) Gray else Panel, size = Dimens.smallIcon)
          }
          mat.current?.let {
            val score = if (height < Dimens.tileMinHeight * 2) {
              stringResource(R.string.score, it.score.red, it.score.blue)
            } else stringResource(R.string.grid_score, it.redAthlete?.lastName.orEmpty(),
              it.score.red, it.score.blue, it.blueAthlete?.lastName.orEmpty())
            Text(score,
              Modifier.align(Alignment.BottomStart).padding(Dimens.compact)
                .background(Ink.copy(alpha = .8f), LigaShapes.field).padding(Dimens.tiny),
              color = Panel, fontSize = LigaType.caption,
              fontWeight = Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
          }
        }
      }
    }
  }
}

@Composable
private fun SharedFrame(layer: GraphicsLayer, quad: Int?) {
  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
    Canvas(Modifier.fillMaxWidth().aspectRatio(16f / 9).clipToBounds()) {
      if (layer.size.width == 0 || layer.size.height == 0) return@Canvas
      val factor = if (quad == null) 1f else 2f
      withTransform({
        if (quad != null) translate(-size.width * ((quad - 1) % 2), -size.height * ((quad - 1) / 2))
        scale(factor * size.width / layer.size.width, factor * size.height / layer.size.height, Offset.Zero)
      }) { drawLayer(layer) }
    }
  }
}

@Composable
internal fun NoVideo(mat: BroadcastMat, grid: Boolean = false) {
  VideoPlaceholder(
    stringResource(if (mat.current == null) R.string.waiting_live else R.string.score_only),
    grid = grid,
    score = mat.current?.score?.let { stringResource(R.string.score, it.red, it.blue) }
  )
}
