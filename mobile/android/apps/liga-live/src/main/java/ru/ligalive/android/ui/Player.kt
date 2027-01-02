package ru.ligalive.android.ui

import android.net.ConnectivityManager
import android.net.Network
import android.view.TextureView
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.media3.datasource.HttpDataSource
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.collect
import ru.ligalive.android.MainActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import androidx.media3.common.*
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*

internal enum class VideoFailure { Network, Unavailable }

internal fun videoFailure(code: Int): VideoFailure = when (code) {
  PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW,
  PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
  PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
  PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
  PlaybackException.ERROR_CODE_TIMEOUT -> VideoFailure.Network
  else -> VideoFailure.Unavailable
}

internal fun retryDelay(playing: Boolean, failure: VideoFailure?, attempt: Int): Long? =
  if (playing && failure == VideoFailure.Network) 1000L shl attempt.coerceIn(0, 4) else null

internal class Playback(val player: ExoPlayer, val live: Boolean) : Player.Listener {
  var failure by mutableStateOf<VideoFailure?>(null)
    private set
  var ready by mutableStateOf(false)
    private set
  var buffering by mutableStateOf(false)
    private set
  var playing by mutableStateOf(live)
    private set
  var muted by mutableStateOf(live)
    private set
  var quality by mutableStateOf<Int?>(null)
    private set
  // Ошибка может повториться до следующего кадра Compose, когда значение
  // failure уже снова Network. Каждая попытка должна запустить новый таймер.
  var attempt by mutableIntStateOf(0)
    private set
  private var reconnects = 0
  private var choice: TrackSelectionOverride? = null
  var tracks by mutableStateOf(Tracks.EMPTY)
    private set

  override fun onTracksChanged(value: Tracks) { tracks = value }
  override fun onPlayerError(error: PlaybackException) {
    val status = (error.cause as? HttpDataSource.InvalidResponseCodeException)?.responseCode
    failure = if (status == 408 || status == 429 || status in 500..599) VideoFailure.Network
      else videoFailure(error.errorCode)
  }
  override fun onPlaybackStateChanged(state: Int) {
    ready = state == Player.STATE_READY
    buffering = state == Player.STATE_BUFFERING
    if (ready) reconnects = 0
    if (state == Player.STATE_ENDED) playing = false
  }

  fun timeout() {
    if (!buffering || failure != null) return
    failure = VideoFailure.Network
    player.stop()
  }

  suspend fun reconnect() {
    val wait = retryDelay(playing, failure, reconnects) ?: return
    delay(wait)
    if (playing && failure == VideoFailure.Network) {
      reconnects++
      retry()
    }
  }

  fun togglePlay() {
    if (playing) pause() else play()
  }

  fun retry() {
    attempt++
    failure = null
    // Для архива Media3 сохраняет текущую позицию при stop/prepare.
    if (live) player.seekToDefaultPosition()
    player.prepare()
    play()
  }

  fun play(offsetMs: Long? = null) {
    if (failure != null) {
      failure = null
      player.prepare()
    }
    if (offsetMs != null) player.seekTo(offsetMs)
    else if (player.playbackState == Player.STATE_ENDED) player.seekToDefaultPosition()
    playing = true
    player.play()
  }

  fun pause() {
    playing = false
    player.pause()
  }

  fun chooseQuality(height: Int?, override: TrackSelectionOverride?) {
    quality = height
    choice = override
    configureVideo(preview = false)
  }

  private var inGrid = false

  fun configureVideo(preview: Boolean) {
    inGrid = preview
    val params = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO)
    // В сетке volume=0 оставляет аудиодекодер и AudioTrack работающими
    // на каждом ковре. Декодируем звук только для выбранного источника.
    params.setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, preview && muted)
    if (preview) params.setMaxVideoSize(854, 480)
    else {
      params.setMaxVideoSize(Int.MAX_VALUE, Int.MAX_VALUE)
      choice?.let { params.setOverrideForType(it) }
    }
    player.trackSelectionParameters = params.build()
  }

  fun toggleMute() = setSound(muted)

  fun setSound(enabled: Boolean) {
    if (muted == !enabled) return
    muted = !enabled
    if (inGrid) configureVideo(true)
    player.volume = if (muted) 0f else 1f
  }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
private fun createPlayer(context: android.content.Context): ExoPlayer {
  val renderers = DefaultRenderersFactory(context)
    .setEnableDecoderFallback(true)
    .setMediaCodecSelector { mime, secure, tunneling ->
      val codecs = MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling)
      // Goldfish при адаптивной смене разрешения оставляет старый размер буфера.
      codecs.sortedBy { it.name == "c2.goldfish.h264.decoder" }
    }
  return ExoPlayer.Builder(context, renderers).build()
}

@Composable
internal fun rememberPlayback(video: Video, live: Boolean, preview: Boolean = false): Playback {
  val activity = requireNotNull(LocalActivity.current)
  val playback = remember(activity, video.hlsUrl, live) {
    Playback(createPlayer(activity), live)
  }
  val player = playback.player
  DisposableEffect(playback) {
    player.addListener(playback)
    player.setMediaItem(MediaItem.fromUri(media(video.hlsUrl)))
    player.volume = if (live) 0f else 1f
    playback.configureVideo(preview)
    onDispose {
      player.removeListener(playback)
      player.release()
    }
  }
  LaunchedEffect(playback, preview) { playback.configureVideo(preview) }
  LifecycleStartEffect(player) {
    if (player.playbackState == Player.STATE_IDLE && playback.failure == null) {
      if (live && playback.playing) player.seekToDefaultPosition()
      player.prepare()
    }
    if (playback.playing) player.play()
    onStopOrDispose {
      // Пауза не останавливает обновление live HLS. В видимом PiP экран остаётся STARTED.
      player.pause()
      if (live) player.stop()
    }
  }
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(owner, playback) {
    val network = activity.getSystemService(ConnectivityManager::class.java) ?: return@LaunchedEffect
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
      callbackFlow {
        val callback = object : ConnectivityManager.NetworkCallback() {
          override fun onAvailable(network: Network) { trySend(Unit) }
        }
        network.registerDefaultNetworkCallback(callback)
        awaitClose { network.unregisterNetworkCallback(callback) }
      }.collect {
        if (playback.playing && playback.failure == VideoFailure.Network) playback.retry()
      }
    }
  }
  // Таймауты сети измеряются реальным временем, независимо от часов анимации.
  LaunchedEffect(owner, playback, playback.buffering, playback.failure, playback.playing, playback.attempt) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
      kotlinx.coroutines.withContext(Dispatchers.Main.immediate) {
        if (playback.failure != null) playback.reconnect()
        else if (playback.buffering) {
          delay(12_000)
          playback.timeout()
        }
      }
    }
  }
  return playback
}

@Composable
internal fun VideoTexture(player: ExoPlayer, modifier: Modifier) {
  key(player) {
    AndroidView(factory = { TextureView(it).also(player::setVideoTextureView) },
      modifier = modifier, onRelease = { player.clearVideoTextureView(it) })
  }
}

// Верхний вырез не касается нижней панели. Отступ под него затемнял середину видео.
internal fun Modifier.playerControlInsets(cutout: WindowInsets) =
  windowInsetsPadding(cutout.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))

@Composable
internal fun PlayerBox(
  video: Video, playback: Playback, hidden: Boolean, toggle: () -> Unit, controls: Boolean = true,
  sound: (() -> Unit)? = null, switchMat: ((Int) -> Unit)? = null
) {
  val activity = LocalActivity.current as? MainActivity
  val pip = activity?.pip == true
  val player = playback.player
  var visible by remember(playback, hidden) { mutableStateOf(true) }
  var menu by remember(playback) { mutableStateOf(false) }
  var dragging by remember(playback) { mutableStateOf(false) }
  var feedback by remember(playback) { mutableIntStateOf(0) }
  if (controls) {
    DisposableEffect(activity, playback, playback.playing, playback.ready) {
      activity?.allowAutoPip(playback.playing && playback.ready)
      onDispose { activity?.allowAutoPip(false) }
    }
    LaunchedEffect(visible, hidden, playback.playing, menu, dragging, feedback) {
      if (feedback != 0) {
        delay(700)
        feedback = 0
      } else if (visible && hidden && playback.playing && !menu && !dragging) {
        delay(4000)
        visible = false
      }
    }
  }
  val gestures = if (!controls || pip) Modifier else Modifier.playerGestures(playback, switchMat,
    tap = { visible = !visible }, feedback = { forward ->
      visible = true
      feedback = when (forward) {
        true -> R.string.player_forward
        false -> R.string.player_rewind
        null -> if (playback.playing) R.string.play else R.string.player_pause
      }
    })
  Box(Modifier.fillMaxSize().clipToBounds().then(gestures), contentAlignment = Alignment.Center) {
    Box(Modifier.aspectRatio(16f / 9).clipToBounds()) {
      VideoTexture(player,
        modifier = Modifier.fillMaxSize().graphicsLayer {
          video.quad?.let {
            scaleX = 2f
            scaleY = 2f
            translationX = size.width * if (it % 2 == 1) .5f else -.5f
            translationY = size.height * if (it <= 2) .5f else -.5f
          }
        })
    }
    if (controls && visible && !pip) {
      if (feedback != 0) Text(stringResource(feedback),
        Modifier.background(Color.Black.copy(alpha = .7f), CircleShape).padding(Dimens.medium), color = Panel)
      val inset = if (hidden) Modifier.playerControlInsets(WindowInsets.displayCutout) else Modifier
      Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = .6f)).then(inset)) {
        if (!playback.live) ArchiveProgress(player, dragging, { dragging = it })
        Row(verticalAlignment = Alignment.CenterVertically) {
          val pause = stringResource(R.string.player_pause)
          IconButton(playback::togglePlay) {
            if (playback.playing) Text(stringResource(R.string.pause_symbol),
              Modifier.semantics { contentDescription = pause }, color = Panel)
            else Glyph("play", stringResource(R.string.play), Panel)
          }
          if (sound != null) {
            IconButton(sound) {
              Glyph(if (playback.muted) "mute" else "volume",
                stringResource(if (playback.muted) R.string.unmute else R.string.mute), Panel)
            }
          } else if (playback.live || hidden) VolumeButton(playback)
          QualityMenu(playback, menu, { menu = it })
          Spacer(Modifier.weight(1f))
          if (activity?.supportsPip == true) {
            IconButton({ activity.enterPip() }) { Glyph("pip", stringResource(R.string.pip), Panel) }
          }
          IconButton(toggle) { Glyph("full", stringResource(if (hidden) R.string.collapse else R.string.fullscreen), Panel) }
        }
      }
    }
  }
}

@Composable
internal fun VolumeButton(playback: Playback, modifier: Modifier = Modifier) {
  IconButton(playback::toggleMute, modifier) {
    if (playback.muted) Glyph("mute", stringResource(R.string.unmute), Panel) else Glyph("volume", stringResource(R.string.mute), Panel)
  }
}

@Composable
private fun ArchiveProgress(player: Player, dragging: Boolean, drag: (Boolean) -> Unit, modifier: Modifier = Modifier) {
  var fraction by remember(player) { mutableFloatStateOf(0f) }
  val seeking by rememberUpdatedState(dragging)
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(player, owner) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
      while (true) {
        val duration = player.duration
        if (!seeking && duration > 0) fraction = (player.currentPosition.toFloat() / duration).coerceIn(0f, 1f)
        delay(500)
      }
    }
  }
  Slider(fraction, { drag(true); fraction = it }, modifier.height(Dimens.seekHeight).padding(horizontal = Dimens.medium),
    colors = SliderDefaults.colors(thumbColor = Panel, activeTrackColor = Red),
    onValueChangeFinished = {
      if (player.duration > 0) player.seekTo((fraction * player.duration).toLong())
      drag(false)
    })
}

@Composable
private fun QualityMenu(playback: Playback, menu: Boolean, show: (Boolean) -> Unit, modifier: Modifier = Modifier) {
  Box(modifier) {
    TextButton({ show(true) }) {
      Text(playback.quality?.let { stringResource(R.string.quality_height, it) }
        ?: stringResource(R.string.auto_quality), color = Panel)
    }
    DropdownMenu(menu, { show(false) }) {
      DropdownMenuItem({ Text(stringResource(R.string.auto_quality)) }, {
        playback.chooseQuality(null, null)
        show(false)
      })
      playback.tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }.forEach { group ->
        for (i in 0 until group.length) {
          val h = group.getTrackFormat(i).height
          if (h <= 0 || !group.isTrackSupported(i)) continue
          DropdownMenuItem({ Text(stringResource(R.string.quality_height, h)) }, {
            playback.chooseQuality(h, TrackSelectionOverride(group.mediaTrackGroup, i))
            show(false)
          })
        }
      }
    }
  }
}
