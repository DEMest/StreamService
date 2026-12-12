package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.*
import coil.compose.AsyncImage
import ru.ligalive.android.*
import ru.ligalive.android.domain.*

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import android.content.pm.ActivityInfo
import android.app.PictureInPictureParams
import android.util.Rational
import android.view.TextureView
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.*
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.delay

@Composable
fun Detail(b: Bout, vm: LigaViewModel, s: State, hidden: Boolean, expand: (Boolean) -> Unit, back: () -> Unit) {
  ObserveScoreboard(vm, b.eventId)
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
  BackHandler(wide) { toggle() }
  DisposableEffect(Unit) { onDispose { if (wide) toggle() } }
  Column(if (hidden) Modifier.fillMaxSize().background(Color.Black) else
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp)) {
    if (!hidden) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      IconButton(back) { Glyph("back", "Назад") }
      Text("${b.redAthlete?.lastName ?: "—"} — ${b.blueAthlete?.lastName ?: "—"}",
        Modifier.weight(1f), fontSize = 19.sp, fontWeight = Bold)
      FilledTonalButton({}, enabled = false) { Glyph("multi", null); Text(" Мультивью") }
    }
    Column(if (hidden) Modifier.fillMaxSize() else Modifier.fillMaxWidth().padding(top = 8.dp)
      .background(Panel, RoundedCornerShape(16.dp)).border(1.dp, Field, RoundedCornerShape(16.dp)).padding(12.dp),
      verticalArrangement = if (hidden) Arrangement.Center else Arrangement.spacedBy(14.dp)) {
      if (!hidden) {
        Badge(b)
        ScoreRow(b, true)
      }
      Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).clip(RoundedCornerShape(if (hidden) 0.dp else 20.dp))
        .background(Ink), contentAlignment = Alignment.Center) {
        val video = b.video
        if (video != null) key(video) { PlayerBox(video, b.status == "live", hidden, ::toggle) }
        else {
          for (size in listOf(146, 104, 60)) Box(Modifier.size(size.dp).border(2.dp, Gold.copy(alpha = .4f), CircleShape))
          Text(if (b.status == "waiting") "Ожидаем начало" else "Видео недоступно",
            Modifier.background(Ink).padding(6.dp))
          if (hidden) TextButton(::toggle, Modifier.align(Alignment.BottomEnd)) { Text("Вернуться") }
        }
        if (!hidden) Column(Modifier.align(Alignment.CenterEnd).padding(end = 4.dp),
          horizontalAlignment = Alignment.CenterHorizontally) {
          IconButton({ vm.like(b) }, Modifier.background(Field, CircleShape), enabled = !s.busy) {
            Glyph("heart", if (b.liked) "Убрать лайк" else "Нравится", if (b.liked) Red else Color.White)
          }
          Text(b.likeCount.toString(), fontSize = 11.sp)
          IconButton({}, enabled = false) { Glyph("chat", "Чат", Gray) }
          Text("чат", color = Gray, fontSize = 11.sp)
        }
      }
      if (!hidden) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(b.caption(), Modifier.weight(1f), fontSize = 12.sp)
          TextButton({}, enabled = false) { Glyph("flip", null, Gray); Text("Оборот") }
        }
        b.partner?.let {
          Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            AsyncImage(media(it.logoUrl), null, Modifier.size(40.dp))
            Column {
              Text("ПАРТНЁР ТУРНИРА", fontSize = 11.sp, color = Red)
              Text(it.text)
            }
          }
        }
        Hint(s.error)
      }
    }
  }
}

@Composable
private fun PlayerBox(video: Video, live: Boolean, hidden: Boolean, toggle: () -> Unit) {
  val activity = LocalActivity.current ?: return
  val url = media(video.hlsUrl)
  val player = remember(url) {
    ExoPlayer.Builder(activity).build().apply {
      setMediaItem(MediaItem.fromUri(url))
      volume = if (live) 0f else 1f
      playWhenReady = live
      prepare()
    }
  }
  var error by remember(url) { mutableStateOf(false) }
  var playing by remember(url) { mutableStateOf(live) }
  var muted by remember(url) { mutableStateOf(live) }
  var tracks by remember(url) { mutableStateOf(Tracks.EMPTY) }
  var quality by remember(url) { mutableStateOf("Авто") }
  var menu by remember { mutableStateOf(false) }
  var fraction by remember { mutableFloatStateOf(0f) }
  DisposableEffect(player) {
    player.addListener(object : Player.Listener {
      override fun onTracksChanged(value: Tracks) { tracks = value }
      override fun onPlayerError(e: PlaybackException) { error = true }
      override fun onPlaybackStateChanged(state: Int) {
        if (state == Player.STATE_ENDED) playing = false
      }
    })
    onDispose { player.release() }
  }
  LifecycleStartEffect(player) {
    if (playing) player.play()
    onStopOrDispose { player.pause() }
  }
  LaunchedEffect(player, live) {
    while (!live) {
      if (player.duration > 0) fraction = (player.currentPosition.toFloat() / player.duration).coerceIn(0f, 1f)
      delay(500)
    }
  }
  Box(Modifier.fillMaxSize().clipToBounds()) {
    AndroidView(factory = { TextureView(it) }, update = { player.setVideoTextureView(it) },
      modifier = Modifier.fillMaxSize().graphicsLayer {
        video.quad?.let {
          scaleX = 2f
          scaleY = 2f
          translationX = size.width * if (it % 2 == 1) .5f else -.5f
          translationY = size.height * if (it <= 2) .5f else -.5f
        }
      })
    if (error) Button({ error = false; player.prepare() }, Modifier.align(Alignment.Center)) { Text("Повторить") }
    if (!hidden || !activity.isInPictureInPictureMode) {
      Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = .6f))) {
        if (!live) Slider(fraction, { fraction = it }, Modifier.height(26.dp).padding(horizontal = 12.dp),
          onValueChangeFinished = { if (player.duration > 0) player.seekTo((fraction * player.duration).toLong()) })
        Row(verticalAlignment = Alignment.CenterVertically) {
          TextButton({
            if (player.playbackState == Player.STATE_ENDED) player.seekTo(0)
            playing = !playing
            player.playWhenReady = playing
          }) { Text(if (playing) "Ⅱ" else "▶") }
          IconButton({ muted = !muted; player.volume = if (muted) 0f else 1f }) {
            if (muted) Glyph("mute", "Включить звук") else Text("Звук")
          }
          Box {
            TextButton({ menu = true }) { Text(quality) }
            DropdownMenu(menu, { menu = false }) {
              DropdownMenuItem({ Text("Авто") }, {
                player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                  .clearOverridesOfType(C.TRACK_TYPE_VIDEO).build()
                quality = "Авто"
                menu = false
              })
              tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }.forEach { group ->
                for (i in 0 until group.length) {
                  val h = group.getTrackFormat(i).height
                  if (h <= 0 || !group.isTrackSupported(i)) continue
                  DropdownMenuItem({ Text("${h}p") }, {
                    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                      .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, i)).build()
                    quality = "${h}p"
                    menu = false
                  })
                }
              }
            }
          }
          if (activity.packageManager.hasSystemFeature("android.software.picture_in_picture")) {
            TextButton({
              activity.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build())
            }) { Text("PiP") }
          }
          IconButton(toggle) { Glyph("full", if (hidden) "Свернуть" else "На весь экран") }
        }
      }
    }
  }
}
