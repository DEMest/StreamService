package ru.ligalive.android

import android.os.SystemClock
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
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
  @get:Rule val compose = createComposeRule()
  private var players = emptyMap<Int, Playback>()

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

  private fun tile(number: Int) = compose.onNodeWithText("Ковёр $number")

  private fun checkGrid(sources: Int) {
    compose.waitUntil(30_000) {
      compose.runOnIdle {
        players.size == 4 && players.values.all { it.player.isPlaying && it.failure == null }
      }
    }
    compose.runOnIdle { assertEquals(sources, players.values.distinct().size) }
    for (number in 1..4) {
      compose.waitUntil(10_000) { hasFrame(tile(number), number) }
    }
  }

  private fun quality(from: String, height: Int) {
    compose.onNodeWithText(from).performClick()
    compose.onNodeWithText("${height}p").performClick()
    compose.waitUntil(25_000) {
      compose.runOnIdle {
        val player = players.getValue(1).player
        player.isPlaying && player.videoSize.height == height
      }
    }
    compose.waitUntil(10_000) { hasFrame(compose.onNodeWithTag("video"), 1) }
  }

  @Test fun liveGridQualityAndRecovery() {
    val mode = InstrumentationRegistry.getArguments().getString("playerMode")
    if (!BuildConfig.APPLICATION_ID.endsWith(".demo.ci")) assumeNotNull(mode)
    require(mode == "single" || mode == "composite")
    require(BuildConfig.API == "http://127.0.0.1:3101/")
    val event = runBlocking { Network.create(BuildConfig.API, Access()).event("android-player-demo") }
    val mats = event.venues.sortedBy { it.number }.map {
      BroadcastMat(it.number, Video(requireNotNull(it.hlsUrl), it.quad), null, emptyList())
    }
    val sources = if (mode == "single") 4 else 1
    assertEquals(listOf(1, 2, 3, 4), mats.map { it.number })
    assertEquals(sources, mats.map { it.video?.hlsUrl }.distinct().size)
    var state by mutableStateOf(BroadcastState(Broadcast(event.id, mats), number = 1, loading = false))
    compose.setContent {
      LigaTheme {
        val grid = rememberLazyGridState()
        val current = rememberBroadcastPlayers(state, grid, !state.expanded, active = true)
        SideEffect { players = current }
        if (!state.expanded) {
          MatGrid(state, grid, current, { state = state.copy(number = it, expanded = true) }, {}, Modifier.fillMaxSize())
        } else {
          Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).testTag("video")) {
            PlayerBox(requireNotNull(state.selected?.video), current.getValue(state.number!!), true, {})
          }
        }
      }
    }
    checkGrid(sources)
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
    quality("360p", 1080)
    compose.runOnIdle { state = state.copy(expanded = false) }
    checkGrid(sources)
    tile(4).performClick()
    compose.waitUntil(15_000) { hasFrame(compose.onNodeWithTag("video"), 4) }
    compose.runOnIdle { state = state.copy(expanded = false) }
    checkGrid(sources)
  }
}
