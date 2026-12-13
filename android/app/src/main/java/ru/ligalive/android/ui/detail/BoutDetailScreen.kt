package ru.ligalive.android.ui.detail

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

import android.content.pm.ActivityInfo
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlin.math.abs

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
  Column(modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp)) {
    BoutHeader(bout, onBack, onMultiview)
    val angle by animateFloatAsState(if (back) 180f else 0f, tween(360), label = "Переворот")
    val reverse by remember { derivedStateOf { angle > 90f } }
    val shape = RoundedCornerShape(16.dp)
    val latestFlip by rememberUpdatedState(::flip)
    val swipe = if (!finished) Modifier else Modifier.pointerInput(bout.id) {
      var dx = 0f
      detectHorizontalDragGestures(
        onDragStart = { dx = 0f },
        onDragEnd = { if (abs(dx) > 64.dp.toPx()) latestFlip() },
        onHorizontalDrag = { _, amount -> dx += amount }
      )
    }
    Box(Modifier.weight(1f).fillMaxWidth().padding(top = 8.dp).graphicsLayer {
      rotationY = if (reverse) angle - 180f else angle
      cameraDistance = 16f * density
    }.clip(shape).background(if (finished && !reverse) Ink else Panel)
      .border(1.dp, Color(0xFF2E323C), shape).then(swipe).padding(12.dp)) {
      if (reverse) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
          BoutBackCard(bout, state.moments, retry, { offset ->
            playback?.play(offset)
            flip()
          }, ::flip)
        }
      } else {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
          verticalArrangement = Arrangement.spacedBy(12.dp)) {
          Badge(bout)
          ScoreRow(bout, large = true)
          BoutVideo(bout, playback, false, busy, ::toggle, onLike, ::flip)
          if (finished) {
            Spacer(Modifier.weight(1f))
            ArchiveFooter(state.live, onLive)
          } else {
            Text(bout.caption(), fontSize = 12.sp)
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
    IconButton(onBack, Modifier.width(32.dp)) { Glyph("back", "Назад") }
    Text("${bout.redAthlete?.lastName ?: "—"} — ${bout.blueAthlete?.lastName ?: "—"}",
      Modifier.weight(1f), fontSize = 19.sp, fontWeight = Bold)
    Button(onMultiview) {
      Glyph("multi", null, tint = LocalContentColor.current)
      Spacer(Modifier.width(4.dp))
      Text("Мультивью")
    }
  }
}

@Composable
private fun BoutVideo(
  b: Bout, playback: Playback?, hidden: Boolean, busy: Boolean,
  toggle: () -> Unit, onLike: () -> Unit, flip: () -> Unit
) {
  val finished = b.status == BoutStatus.Finished
  val size = if (finished && !hidden) Modifier.heightIn(min = 340.dp).aspectRatio(1f)
    else Modifier.aspectRatio(16f / 9)
  val failure = playback?.failure
  Box(Modifier.fillMaxWidth().then(size).clip(RoundedCornerShape(if (hidden) 0.dp else 20.dp))
    .background(Ink), contentAlignment = Alignment.Center) {
    val video = b.video
    when {
      failure != null -> VideoErrorContent(failure, playback::retry)
      video != null && playback != null -> Box(Modifier.fillMaxSize()) {
        PlayerBox(video, playback, hidden, toggle)
      }
      else -> {
        Asset("rings", Modifier.size(148.dp))
        Text(if (b.status == BoutStatus.Waiting) "Ожидаем начало" else "Видео недоступно",
          Modifier.background(Ink).padding(6.dp))
      }
    }
    if (hidden && (failure != null || video == null)) {
      TextButton(toggle, Modifier.align(Alignment.BottomEnd)) { Text("Вернуться") }
    }
    if (!hidden && (failure == null || finished)) {
      val controlsHeight = if (finished && playback != null) 80.dp else 0.dp
      Column(Modifier.align(Alignment.CenterEnd).padding(end = 4.dp, bottom = controlsHeight),
        horizontalAlignment = Alignment.CenterHorizontally) {
        val button = Modifier.size(44.dp).background(Color(0xFF2A2E38), CircleShape)
        if (finished && playback != null) {
          VolumeButton(playback, button)
          Spacer(Modifier.height(10.dp))
        }
        IconButton(onLike, button, enabled = !busy) {
          Glyph("heart", if (b.like.liked) "Убрать лайк" else "Нравится", if (b.like.liked) Red else Color.White)
        }
        Text(b.like.count.toString(), fontSize = 11.sp)
        IconButton({}, button, enabled = false) { Glyph("chat", "Чат", Gray) }
        Text("чат", color = Gray, fontSize = 11.sp)
        if (finished) {
          IconButton(flip, Modifier.size(44.dp).background(Gold, CircleShape)) { Glyph("flip", "Оборот", Ink) }
          Text("оборот", fontSize = 11.sp)
        }
      }
    }
  }
}
