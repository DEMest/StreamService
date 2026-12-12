package ru.ligalive.android.ui.broadcast

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import coil.compose.AsyncImage
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.delay
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

private val timeFormat = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault())

@Composable
internal fun ScorePanel(mat: BroadcastMat, audible: Boolean) {
  Column(Modifier.fillMaxWidth().padding(bottom = 8.dp).background(Panel, MatShape)
    .border(1.dp, Color(0xFF2E323C), MatShape).padding(12.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text("КОВЁР ${mat.number} · ЗВУК " + if (audible) "ВКЛЮЧЁН" else "ВЫКЛЮЧЕН",
      color = Gold, fontSize = 11.sp, letterSpacing = .6.sp)
    ScoreLine(mat)
    mat.upcoming.forEach { row ->
      Row(Modifier.fillMaxWidth().background(Field, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        row.time?.let { Text(timeFormat.format(it), fontSize = 12.sp) }
        Text("${row.bout.redAthlete?.lastName ?: "—"} — ${row.bout.blueAthlete?.lastName ?: "—"}",
          Modifier.weight(1f), fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text("ожидание", fontSize = 11.sp, color = Gray)
      }
    }
  }
}

@Composable
private fun ScoreLine(mat: BroadcastMat) {
  val bout = mat.current
  if (bout == null) {
    Text("Ожидание схватки", color = Gray)
    return
  }
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    CornerName(bout.redAthlete, Color(0xFFE52E2E), Modifier.weight(1f))
    Column(Modifier.weight(1.3f), horizontalAlignment = Alignment.CenterHorizontally) {
      Text("${bout.score.red} : ${bout.score.blue}", fontSize = 28.sp, fontWeight = Bold)
      mat.clock?.let { clock ->
        val seconds by produceState(clock.seconds(System.nanoTime() / 1_000_000), clock) {
          do {
            value = clock.seconds(System.nanoTime() / 1_000_000)
            if (!clock.running || value == 0L) break
            delay(150)
          } while (true)
        }
        Text("%02d:%02d · %d-й период".format(seconds / 60, seconds % 60, clock.period), color = Gray, fontSize = 11.sp)
      }
    }
    CornerName(bout.blueAthlete, Color(0xFF137CDB), Modifier.weight(1f))
  }
}

@Composable
private fun CornerName(athlete: Athlete?, accent: Color, modifier: Modifier) {
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.size(56.dp).clip(CircleShape).background(Field).border(3.dp, accent, CircleShape),
      contentAlignment = Alignment.Center) {
      if (athlete?.photoUrl != null) AsyncImage(media(athlete.photoUrl), null,
        Modifier.padding(3.dp).fillMaxSize().clip(CircleShape), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
      else Text(athlete?.let { it.firstName.take(1) + it.lastName.take(1) } ?: "—", fontSize = 14.sp)
    }
    Text(athlete?.lastName ?: "—", fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(athlete?.school.orEmpty(), color = Gray, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
internal fun ExpandedMat(state: BroadcastState, mat: BroadcastMat, hidden: Boolean,
  fullscreen: (Boolean) -> Unit, sound: (Int) -> Unit, grid: () -> Unit, open: (Int) -> Unit, card: (Bout) -> Unit) {
  val others = state.broadcast?.mats.orEmpty().filter { it.number != mat.number }
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val otherWidth = (maxWidth - 16.dp) / 3
    val height = if (hidden) maxHeight else (maxHeight - if (others.isEmpty()) 230.dp else 320.dp).coerceAtLeast(190.dp)
    Column(if (hidden) Modifier.fillMaxSize() else Modifier.verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(12.dp)) {
      Box(Modifier.fillMaxWidth().height(height).clip(if (hidden) RectangleShape else MatShape).background(MatSurface)) {
        val video = mat.video
        if (video == null) NoVideo(mat) else {
          val playback = rememberPlayback(video, true)
          var controls by remember(playback) { mutableStateOf(false) }
          LaunchedEffect(playback, state.muted) { if (playback.muted != state.muted) playback.toggleMute() }
          if (playback.failure == null) {
            Box(Modifier.fillMaxSize().clickable { controls = !controls }) {
              PlayerBox(video, playback, hidden, { fullscreen(!hidden) }, controls || hidden, volume = false)
            }
            if (!hidden) {
              Row(Modifier.padding(12.dp).background(Red, CircleShape).padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Glyph("dot", null, size = 6)
                Text("  LIVE", fontSize = 11.sp)
              }
              IconButton({ sound(mat.number) }, Modifier.align(Alignment.BottomStart)
                .padding(start = 12.dp, bottom = if (controls) 56.dp else 12.dp).background(Panel, CircleShape)) {
                Glyph(if (state.muted) "mute" else "volume", if (state.muted) "Включить звук" else "Выключить звук")
              }
            }
          } else Column(Modifier.align(Alignment.Center)) {
            Hint("Видео недоступно", playback::retry)
            if (hidden) TextButton({ fullscreen(false) }) { Text("Вернуться") }
          }
        }
      }
      if (!hidden) {
        ScoreLine(mat)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          OutlinedButton(grid, Modifier.weight(1f).height(48.dp), border = BorderStroke(1.dp, Gold)) {
            Glyph("arrow_right", null)
            Text("  К сетке", color = Color.White)
          }
          OutlinedButton({ mat.current?.let(card) }, Modifier.weight(1f).height(48.dp), enabled = mat.current != null,
            contentPadding = PaddingValues(4.dp), border = BorderStroke(1.dp, Gold)) {
            Text("Карточка схватки", color = if (mat.current == null) Gray else Color.White)
          }
        }
        if (others.isNotEmpty()) {
          Text("ДРУГИЕ КОВРЫ", fontSize = 11.sp, color = Gray, letterSpacing = .6.sp)
          Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            others.forEach { item ->
              Box(Modifier.width(otherWidth).height(56.dp).clip(RoundedCornerShape(12.dp))
                .background(MatSurface).clickable { open(item.number) }, contentAlignment = Alignment.Center) {
                Text("Ковёр ${item.number}" + (item.current?.score?.let { " · ${it.red}:${it.blue}" } ?: ""), fontSize = 11.sp)
              }
            }
          }
        }
        Row(Modifier.fillMaxWidth().background(Field, CircleShape).padding(horizontal = 14.dp, vertical = 6.dp),
          verticalAlignment = Alignment.CenterVertically) {
          Glyph("chat", null)
          Text("  Чат эфира", Modifier.weight(1f), fontSize = 12.sp)
          Glyph("down", null)
        }
      }
    }
  }
}
