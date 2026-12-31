package ru.ligalive.android.ui.detail

import android.content.pm.ActivityInfo
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlin.math.abs
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

@Composable
fun BoutDetailScreen(
  bout: Bout, hidden: Boolean, busy: Boolean, error: String?, expand: (Boolean) -> Unit,
  onBack: () -> Unit, onLike: () -> Unit, onLive: (Bout) -> Unit,
  onMultiview: () -> Unit,
  vm: BoutDetailViewModel = hiltViewModel()
) {
  val state by vm.ui.collectAsStateWithLifecycle()
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(owner, vm, bout.id, bout.eventId, bout.venueNumber, bout.status) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { vm.observeMat(bout) }
  }
  BoutDetailContent(bout, state, hidden, busy, error, expand, onBack, onLike, onLive,
    onMultiview, { vm.flip(bout) }, { vm.load(bout) })
}

@Composable
private fun BoutDetailContent(
  bout: Bout, state: BoutDetailUiState, hidden: Boolean, busy: Boolean, error: String?,
  expand: (Boolean) -> Unit, onBack: () -> Unit, onLike: () -> Unit, onLive: (Bout) -> Unit,
  onMultiview: () -> Unit, onFlip: () -> Unit, retry: () -> Unit, modifier: Modifier = Modifier
) {
  val activity = LocalActivity.current ?: return
  var wide by remember { mutableStateOf(false) }
  fun toggle() {
    wide = !wide
    expand(wide)
    activity.requestedOrientation = if (wide) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
      else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
    if (wide) controller.hide(WindowInsetsCompat.Type.systemBars()) else controller.show(WindowInsetsCompat.Type.systemBars())
  }
  DisposableEffect(activity) { onDispose { if (wide) toggle() } }
  val finished = bout.status == BoutStatus.Finished
  val playback = bout.video?.let { rememberPlayback(it, !finished) }
  val back = finished && state.back
  fun flip() {
    if (!back) playback?.pause()
    onFlip()
  }
  BackHandler(wide || back) { if (wide) toggle() else flip() }
  if (hidden) {
    Box(modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
      BoutVideo(bout, playback, true, busy, ::toggle, onLike, ::flip)
    }
    return
  }
  Column(modifier.fillMaxSize().padding(horizontal = Dimens.gutter, vertical = Dimens.small)) {
    BoutHeader(bout, onBack, onMultiview)
    val angle by animateFloatAsState(if (back) 180f else 0f, tween(360), label = "boutFlip")
    val reverse by remember { derivedStateOf { angle > 90f } }
    val shape = LigaShapes.card
    val latestFlip by rememberUpdatedState(::flip)
    val swipe = if (!finished) Modifier else Modifier.pointerInput(bout.id) {
      var dx = 0f
      detectHorizontalDragGestures(
        onDragStart = { dx = 0f },
        onDragEnd = { if (abs(dx) > Dimens.horizontalSwipe.toPx()) latestFlip() },
        onHorizontalDrag = { _, amount -> dx += amount }
      )
    }
    Box(Modifier.weight(1f).fillMaxWidth().padding(top = Dimens.small).graphicsLayer {
      rotationY = if (reverse) angle - 180f else angle
      cameraDistance = 16f * density
    }.clip(shape).background(Panel)
      .border(Dimens.stroke, Outline, shape).then(swipe).padding(Dimens.medium)) {
      if (reverse) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
          BoutBackCard(bout, state.moments, retry, { offset ->
            playback?.play(offset)
            flip()
          }, ::flip)
        }
      } else {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
          verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
          Badge(bout)
          ScoreRow(bout, large = true)
          BoutVideo(bout, playback, false, busy, ::toggle, onLike, ::flip)
          if (finished) {
            Spacer(Modifier.weight(1f))
            ArchiveFooter(state.live, onLive)
          } else {
            Text(bout.caption(), fontSize = LigaType.label)
            bout.partner?.let { PartnerBlock(it, false) }
          }
          Hint(error)
        }
      }
    }
  }
}

@Composable
private fun BoutHeader(bout: Bout, onBack: () -> Unit, onMultiview: () -> Unit, modifier: Modifier = Modifier) {
  Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    IconButton(onBack, Modifier.width(Dimens.smallControl)) { Glyph("back", stringResource(R.string.back)) }
    Text(stringResource(R.string.versus, bout.redAthlete?.lastName ?: "—", bout.blueAthlete?.lastName ?: "—"),
      Modifier.weight(1f), fontSize = LigaType.boutTitle, fontWeight = Bold)
    Button(onMultiview) {
      Glyph("multi", null, tint = LocalContentColor.current)
      Spacer(Modifier.width(Dimens.tiny))
      Text(stringResource(R.string.multiview))
    }
  }
}

@Composable
private fun BoutVideo(
  b: Bout, playback: Playback?, hidden: Boolean, busy: Boolean,
  toggle: () -> Unit, onLike: () -> Unit, flip: () -> Unit
) {
  val finished = b.status == BoutStatus.Finished
  val size = if (finished && !hidden) Modifier.heightIn(min = Dimens.archiveMinHeight).aspectRatio(1f)
    else Modifier.aspectRatio(16f / 9)
  val failure = playback?.failure
  Box(Modifier.fillMaxWidth().then(size).clip(if (hidden) androidx.compose.ui.graphics.RectangleShape else LigaShapes.video)
    .background(Ink), contentAlignment = Alignment.Center) {
    CompositionLocalProvider(LocalContentColor provides Panel) {
      val video = b.video
      when {
        failure != null -> VideoErrorContent(failure, playback::retry)
        video != null && playback != null -> Box(Modifier.fillMaxSize()) {
          PlayerBox(video, playback, hidden, toggle)
        }
        else -> {
          Asset("rings", Modifier.size(Dimens.videoPlaceholder))
          Text(stringResource(if (b.status == BoutStatus.Waiting) R.string.waiting_start else R.string.video_unavailable),
            Modifier.background(Ink).padding(Dimens.compact))
        }
      }
      if (hidden && (failure != null || video == null)) {
        TextButton(toggle, Modifier.align(Alignment.BottomEnd)) { Text(stringResource(R.string.return_button), color = Panel) }
      }
      if (!hidden && (failure == null || finished)) {
        val controlsHeight = if (finished && playback != null) Dimens.archiveControls else Dimens.none
        Column(Modifier.align(Alignment.CenterEnd).padding(end = Dimens.tiny, bottom = controlsHeight),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(Dimens.large)) {
          val button = Modifier.size(Dimens.action).background(RaisedPanel, CircleShape)
          if (finished && playback != null) VolumeButton(playback, button)
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            IconButton(onLike, button, enabled = !busy) {
              Glyph("heart", stringResource(if (b.like.liked) R.string.unlike else R.string.like), if (b.like.liked) Red else Color.White)
            }
            Text(b.like.count.toString(), fontSize = LigaType.caption)
          }
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            IconButton({}, button, enabled = false) { Glyph("chat", stringResource(R.string.chat_action), Outline) }
            Text(stringResource(R.string.chat), color = Panel, fontSize = LigaType.caption)
          }
          if (finished) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
              IconButton(flip, Modifier.size(Dimens.action).background(Panel, CircleShape)) {
                Glyph("flip", stringResource(R.string.flip_action), Ink)
              }
              Text(stringResource(R.string.flip), fontSize = LigaType.caption)
            }
          }
        }
      }
    }
  }
}
