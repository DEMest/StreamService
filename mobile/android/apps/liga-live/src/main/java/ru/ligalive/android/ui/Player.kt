package ru.ligalive.android.ui

import android.view.TextureView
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

internal fun liveRetryDelay(live: Boolean, playing: Boolean, failure: VideoFailure?, attempt: Int): Long? =
  if (live && playing && failure == VideoFailure.Network) 1000L shl attempt.coerceIn(0, 4) else null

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
  private var reconnects = 0
  private var choice: TrackSelectionOverride? = null
  var tracks by mutableStateOf(Tracks.EMPTY)
    private set

  override fun onTracksChanged(value: Tracks) { tracks = value }
  override fun onPlayerError(error: PlaybackException) { failure = videoFailure(error.errorCode) }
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
    val wait = liveRetryDelay(live, playing, failure, reconnects) ?: return
    delay(wait)
    if (playing && failure == VideoFailure.Network) {
      reconnects++
      retry()
    }
  }

  fun retry() {
    failure = null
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

  fun configureVideo(preview: Boolean) {
    val params = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO)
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
    player.prepare()
    onDispose {
      player.removeListener(playback)
      player.release()
    }
  }
  LaunchedEffect(playback, preview) { playback.configureVideo(preview) }
  LifecycleStartEffect(player) {
    if (playback.playing) player.play()
    onStopOrDispose { player.pause() }
  }
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(owner, playback, playback.buffering, playback.failure, playback.playing) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
      if (playback.failure != null) playback.reconnect()
      else if (playback.buffering) {
        delay(12_000)
        playback.timeout()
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

@Composable
internal fun PlayerBox(video: Video, playback: Playback, hidden: Boolean, toggle: () -> Unit, controls: Boolean = true, volume: Boolean = true) {
  val activity = LocalActivity.current ?: return
  val player = playback.player
  Box(Modifier.fillMaxSize().clipToBounds(), contentAlignment = Alignment.Center) {
    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).clipToBounds()) {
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
    if (controls && (!hidden || !activity.isInPictureInPictureMode)) {
      Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = .6f))) {
        if (!playback.live) ArchiveProgress(player)
        Row(verticalAlignment = Alignment.CenterVertically) {
          IconButton({ if (playback.playing) playback.pause() else playback.play() }) {
            if (playback.playing) Text(stringResource(R.string.pause_symbol), color = Panel) else Glyph("play", stringResource(R.string.play), Panel)
          }
          if (volume && (playback.live || hidden)) VolumeButton(playback)
          QualityMenu(playback)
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
private fun ArchiveProgress(player: Player, modifier: Modifier = Modifier) {
  var fraction by remember(player) { mutableFloatStateOf(0f) }
  var dragging by remember(player) { mutableStateOf(false) }
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(player, owner) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
      while (true) {
        val duration = player.duration
        if (!dragging && duration > 0) fraction = (player.currentPosition.toFloat() / duration).coerceIn(0f, 1f)
        delay(500)
      }
    }
  }
  Slider(fraction, { dragging = true; fraction = it }, modifier.height(Dimens.seekHeight).padding(horizontal = Dimens.medium),
    colors = SliderDefaults.colors(thumbColor = Panel, activeTrackColor = Red),
    onValueChangeFinished = {
      if (player.duration > 0) player.seekTo((fraction * player.duration).toLong())
      dragging = false
    })
}

@Composable
private fun QualityMenu(playback: Playback, modifier: Modifier = Modifier) {
  val player = playback.player
  var menu by remember(player) { mutableStateOf(false) }
  Box(modifier) {
    TextButton({ menu = true }) {
      Text(playback.quality?.let { stringResource(R.string.quality_height, it) }
        ?: stringResource(R.string.auto_quality), color = Panel)
    }
    DropdownMenu(menu, { menu = false }) {
      DropdownMenuItem({ Text(stringResource(R.string.auto_quality)) }, {
        playback.chooseQuality(null, null)
        menu = false
      })
      playback.tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }.forEach { group ->
        for (i in 0 until group.length) {
          val h = group.getTrackFormat(i).height
          if (h <= 0 || !group.isTrackSupported(i)) continue
          DropdownMenuItem({ Text(stringResource(R.string.quality_height, h)) }, {
            playback.chooseQuality(h, TrackSelectionOverride(group.mediaTrackGroup, i))
            menu = false
          })
        }
      }
    }
  }
}
