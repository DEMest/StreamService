package ru.ligalive.android

import android.os.SystemClock
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import androidx.media3.common.Player
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import ru.ligalive.android.data.Access
import ru.ligalive.android.data.Network
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*
import ru.ligalive.android.ui.broadcast.*

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class PlayerDemoTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
  private var players = emptyMap<Int, Playback>()

  @Test fun bottomControlsIgnoreTopCutoutAndKeepOtherInsets() {
    compose.setContent {
      Box(Modifier.testTag("panel").playerControlInsets(WindowInsets(left = 10, top = 142, right = 20, bottom = 12))) {
        Spacer(Modifier.size(48.dp).testTag("button"))
      }
    }
    val panel = compose.onNodeWithTag("panel").fetchSemanticsNode().size
    val button = compose.onNodeWithTag("button").fetchSemanticsNode().size
    assertEquals(button.height + 12, panel.height)
    assertEquals(button.width + 30, panel.width)
  }

  // Замеряем полосу по всей ширине кадра. Проверка одного пикселя пропустила бы
  // регрессию Goldfish, когда 360p оставалось в левом верхнем углу текстуры.
  private fun hasFrame(node: SemanticsNodeInteraction, number: Int): Boolean {
    val pixels = node.captureToImage().toPixelMap()
    val expected = listOf(0x9E2131, 0x145CA3, 0x187052, 0x904411)[number - 1]
    return (1..19).count { i ->
      // Несколько строк обходят белые линии сетки и текст таймкода.
      (45..55 step 2).any { y ->
        val color = pixels[pixels.width * i / 20, pixels.height * y / 100]
        fun near(component: Float, shift: Int) =
          kotlin.math.abs(component * 255 - ((expected shr shift) and 255)) < 38
        near(color.red, 16) && near(color.green, 8) && near(color.blue, 0)
      }
    } >= 14
  }

  private fun awaitFrame(node: SemanticsNodeInteraction, number: Int, stage: String) {
    // isPlaying срабатывает до вывода первого кадра. Не перегружаем программный
    // рендерер эмулятора непрерывным чтением текстуры во время переключения.
    val deadline = SystemClock.elapsedRealtime() + 25_000
    do {
      if (hasFrame(node, number)) return
      SystemClock.sleep(250)
    } while (SystemClock.elapsedRealtime() < deadline)
    val details = compose.runOnIdle {
      val player = players.getValue(number).player
      "${player.videoSize.width}x${player.videoSize.height}, playing=${player.isPlaying}, " +
        "frames=${player.videoDecoderCounters?.renderedOutputBufferCount}, error=${player.playerError?.errorCode}"
    }
    fail("$stage, ковёр $number: нет полного кадра ($details)")
  }

  private fun tile(number: Int) = compose.onNodeWithText("Ковёр $number")

  private fun checkGrid(sources: Int) {
    compose.waitUntil(30_000) {
      compose.runOnIdle {
        players.size == 4 && players.values.all { it.player.isPlaying && it.failure == null }
      }
    }
    compose.runOnIdle { assertEquals(sources, players.values.distinct().size) }
    for (number in 1..4) {
      awaitFrame(tile(number), number, "Сетка")
    }
  }

  private fun quality(from: String, height: Int) {
    if (compose.onAllNodesWithText(from).fetchSemanticsNodes().isEmpty()) {
      compose.onNodeWithTag("video").performTouchInput { click() }
      compose.waitUntil(5000) { compose.onAllNodesWithText(from).fetchSemanticsNodes().isNotEmpty() }
    }
    compose.onNodeWithText(from).performClick()
    compose.onNodeWithText("${height}p").performClick()
    compose.waitUntil(25_000) {
      compose.runOnIdle {
        val player = players.getValue(1).player
        player.isPlaying && player.videoSize.height == height
      }
    }
    awaitFrame(compose.onNodeWithTag("video"), 1, "Качество $height")
  }

  // Форсируем тот же таймаут, что и при зависании загрузки сегмента.
  // Дальше Media3 сам повторно загружает настоящий HLS стенда.
  private fun interrupt(playback: Playback) {
    playback.onPlaybackStateChanged(Player.STATE_BUFFERING)
    playback.timeout()
    assertEquals(VideoFailure.Network, playback.failure)
  }

  @Test fun archiveGesturesAndRecovery() {
    val mode = InstrumentationRegistry.getArguments().getString("playerMode")
    if (!BuildConfig.APPLICATION_ID.endsWith(".demo.ci")) assumeNotNull(mode)
    require(BuildConfig.API == "http://127.0.0.1:3101/")
    val archive = runBlocking {
      Network.create(BuildConfig.API, Access()).section("android-player-demo", "recordings", 2, null)
        .items.first().recording!!
    }
    val video = Video(archive.hlsUrl, archive.quad)
    lateinit var playback: Playback
    compose.setContent {
      LigaTheme {
        val current = rememberPlayback(video, live = false)
        SideEffect { playback = current }
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).testTag("replay")) {
          PlayerBox(video, current, false, {})
        }
      }
    }
    compose.waitUntil(20_000) { compose.runOnIdle { playback.ready } }
    val replay = compose.onNodeWithTag("replay")
    replay.performTouchInput { doubleClick(centerRight - androidx.compose.ui.geometry.Offset(width * .15f, 0f)) }
    compose.waitUntil(10_000) { compose.runOnIdle { playback.player.currentPosition in 9500L..10500L } }
    compose.runOnIdle { assertFalse(playback.playing) }
    replay.performTouchInput { doubleClick(center) }
    compose.waitUntil(10_000) { compose.runOnIdle { playback.player.isPlaying } }
    val before = compose.runOnIdle {
      val position = playback.player.currentPosition
      interrupt(playback)
      position
    }
    compose.waitUntil(20_000) { compose.runOnIdle { playback.player.isPlaying && playback.failure == null } }
    compose.runOnIdle { assertTrue(playback.player.currentPosition >= before - 500) }
    replay.performTouchInput { doubleClick(center) }
    compose.runOnIdle {
      assertFalse(playback.playing)
      interrupt(playback)
    }
    SystemClock.sleep(1500)
    compose.runOnIdle { assertFalse(playback.player.playWhenReady) }
  }

  @Test fun liveGridQualityAndRecovery() {
    val mode = InstrumentationRegistry.getArguments().getString("playerMode")
    if (!BuildConfig.APPLICATION_ID.endsWith(".demo.ci")) assumeNotNull(mode)
    require(mode == "single" || mode == "composite")
    require(BuildConfig.API == "http://127.0.0.1:3101/")
    val load = InstrumentationRegistry.getArguments().getString("loadMinutes")?.toInt()
    val event = runBlocking { Network.create(BuildConfig.API, Access()).event("android-player-demo") }
    // Сервер стенда раздаёт оба набора HLS независимо от режима тестовой БД.
    val mats = if (load != null) (1..4).map { number ->
      val stream = if (mode == "single") "mat-$number" else "composite"
      val path = "/api/v1/public/orgs/player-demo/streams/$stream/live/hls/master.m3u8"
      BroadcastMat(number, Video(path, number.takeIf { mode == "composite" }), null, emptyList())
    } else event.venues.sortedBy { it.number }.map {
      BroadcastMat(it.number, Video(requireNotNull(it.hlsUrl), it.quad), null, emptyList())
    }
    val sources = if (mode == "single") 4 else 1
    assertEquals(listOf(1, 2, 3, 4), mats.map { it.number })
    assertEquals(sources, mats.map { it.video?.hlsUrl }.distinct().size)
    val opened = SystemClock.elapsedRealtime()
    val firstFrames = mutableSetOf<Playback>()
    var state by mutableStateOf(BroadcastState(Broadcast(event.id, mats), number = 1, loading = false))
    compose.setContent {
      LigaTheme {
        val grid = rememberLazyGridState()
        val current = rememberBroadcastPlayers(state, grid, !state.expanded, active = true)
        SideEffect { players = current }
        if (load != null) {
          current.values.distinct().forEach { playback ->
            DisposableEffect(playback) {
              val listener = object : Player.Listener {
                override fun onRenderedFirstFrame() {
                  if (firstFrames.add(playback)) {
                    val elapsed = SystemClock.elapsedRealtime() - opened
                    android.util.Log.i("LigaLoad", "first_frame_ms $elapsed")
                  }
                }
              }
              playback.player.addListener(listener)
              onDispose { playback.player.removeListener(listener) }
            }
          }
        }
        if (!state.expanded) {
          MatGrid(state, grid, current, { state = state.copy(number = it, expanded = true) }, {}, Modifier.fillMaxSize())
        } else {
          Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).testTag("video")) {
            val playback = current.getValue(state.number!!)
            // Как в ExpandedMat, на время ошибки освобождаем TextureView.
            if (playback.failure == null) PlayerBox(requireNotNull(state.selected?.video), playback, true, {})
          }
        }
      }
    }
    checkGrid(sources)
    if (load != null) {
      compose.runOnIdle { assertEquals(sources, firstFrames.size) }
      require(load in 1..60)
      measureGrid(load, sources)
      checkGrid(sources)
      return
    }
    val scenario = compose.activityRule.scenario
    scenario.moveToState(Lifecycle.State.CREATED)
    InstrumentationRegistry.getInstrumentation().runOnMainSync {
      assertEquals(sources, players.values.distinct().size)
      players.values.distinct().forEach {
        assertEquals(Player.STATE_IDLE, it.player.playbackState)
        assertFalse(it.player.playWhenReady)
      }
    }
    scenario.moveToState(Lifecycle.State.RESUMED)
    checkGrid(sources)
    fun checkSound(number: Int) {
      compose.waitUntil(15000) {
        compose.runOnIdle {
          val audible = players.getValue(number)
          players.values.distinct().all {
            it.tracks.isTypeSelected(androidx.media3.common.C.TRACK_TYPE_AUDIO) == (it === audible)
          }
        }
      }
    }
    checkSound(1)
    compose.runOnIdle { state = state.copy(number = 2) }
    checkSound(2)
    compose.runOnIdle { state = state.copy(number = 1) }
    checkSound(1)
    tile(1).performClick()
    compose.waitUntil(20_000) { compose.runOnIdle { players[1]?.player?.isPlaying == true } }
    quality("Авто", 1080)
    quality("1080p", 360)
    // Переходим через EXT-X-DISCONTINUITY хотя бы один раз. Позиция окна
    // live HLS сдвигается, поэтому считаем выведенные кадры декодера.
    fun frames() = compose.runOnIdle { players.getValue(1).player.videoDecoderCounters!!.renderedOutputBufferCount }
    val end = SystemClock.elapsedRealtime() + 35_000
    var previous = frames()
    while (SystemClock.elapsedRealtime() < end) {
      SystemClock.sleep(3500)
      val next = frames()
      assertTrue("360p: декодер остановился ($previous → $next)", next > previous)
      previous = next
    }
    compose.runOnIdle { interrupt(players.getValue(1)) }
    compose.waitUntil(30_000) {
      compose.runOnIdle {
        val playback = players.getValue(1)
        playback.player.isPlaying && playback.player.videoSize.height == 360
      }
    }
    awaitFrame(compose.onNodeWithTag("video"), 1, "Восстановление 360p")
    quality("360p", 1080)
    compose.runOnIdle { state = state.copy(expanded = false) }
    checkGrid(sources)
    tile(4).performClick()
    awaitFrame(compose.onNodeWithTag("video"), 4, "Раскрытие")
    compose.runOnIdle { state = state.copy(expanded = false) }
    checkGrid(sources)
  }

  private fun measureGrid(minutes: Int, sources: Int) {
    val start = SystemClock.elapsedRealtime()
    val previous = mutableMapOf<androidx.media3.exoplayer.DecoderCounters, Pair<Int, Int>>()
    var lastCpu = android.os.Process.getElapsedCpuTime()
    var lastTime = start
    var lastFrame = start
    while (true) {
      SystemClock.sleep(5000)
      val now = SystemClock.elapsedRealtime()
      val cpu = android.os.Process.getElapsedCpuTime()
      val frames = compose.runOnIdle {
        val unique = players.values.distinct()
        assertEquals(sources, unique.size)
        unique.map { playback ->
          val counters = playback.player.videoDecoderCounters
          counters?.ensureUpdated()
          val rendered = counters?.renderedOutputBufferCount ?: 0
          val dropped = counters?.droppedBufferCount ?: 0
          val old = counters?.let { previous.put(it, rendered to dropped) }
          val shown = rendered - (old?.first ?: 0)
          val lost = dropped - (old?.second ?: 0)
          val state = playback.failure?.name ?: if (playback.player.isPlaying) "ok" else "wait"
          "$shown:$lost:$state"
        }
      }
      val elapsed = now - start
      val usage = 100 * (cpu - lastCpu) / (now - lastTime)
      android.util.Log.i("LigaLoad", "$elapsed $usage ${android.os.Debug.getPss()} ${frames.joinToString(" ")}")
      if (frames.all { it.endsWith(":ok") && it.substringBefore(':').toInt() > 0 }) lastFrame = now
      assertTrue("Сетка не восстановилась за 90 с", now - lastFrame < 90_000)
      if (elapsed >= minutes * 60_000L) break
      lastCpu = cpu
      lastTime = now
    }
  }
}
