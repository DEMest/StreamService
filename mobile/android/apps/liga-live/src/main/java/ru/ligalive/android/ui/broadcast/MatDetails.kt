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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import coil.compose.AsyncImage
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.delay
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*
import ru.ligalive.android.ui.detail.VideoErrorContent

private val timeFormat = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault())

@Composable
internal fun ScorePanel(mat: BroadcastMat, audible: Boolean) {
  Column(Modifier.fillMaxWidth().padding(bottom = Dimens.small).background(Panel, LigaShapes.card)
    .border(Dimens.stroke, Outline, LigaShapes.card).padding(Dimens.medium),
    verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
    Text(stringResource(if (audible) R.string.sound_on else R.string.sound_off, mat.number),
      color = Blue, fontSize = LigaType.caption, letterSpacing = LigaType.tracking)
    ScoreLine(mat)
    mat.upcoming.forEach { row ->
      Row(Modifier.fillMaxWidth().background(Field, LigaShapes.field).padding(horizontal = Dimens.medium, vertical = Dimens.scheduleVertical),
        horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
        row.time?.let { Text(timeFormat.format(it), fontSize = LigaType.label) }
        Text(stringResource(R.string.versus, row.bout.redAthlete?.lastName ?: "—", row.bout.blueAthlete?.lastName ?: "—"),
          Modifier.weight(1f), fontSize = LigaType.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(stringResource(R.string.waiting), fontSize = LigaType.caption, color = Gray)
      }
    }
  }
}

@Composable
private fun ScoreLine(mat: BroadcastMat) {
  val bout = mat.current
  if (bout == null) {
    Text(stringResource(R.string.waiting_bout), color = Gray)
    return
  }
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    CornerName(bout.redAthlete, RedCorner, Modifier.weight(1f))
    Column(Modifier.weight(1.3f), horizontalAlignment = Alignment.CenterHorizontally) {
      Text(stringResource(R.string.score, bout.score.red, bout.score.blue), fontSize = LigaType.heading, fontWeight = Bold)
      mat.clock?.let { PeriodTimer(it) }
    }
    CornerName(bout.blueAthlete, BlueCorner, Modifier.weight(1f))
  }
}

@Composable
private fun PeriodTimer(clock: PeriodClock) {
  val seconds by produceState(clock.seconds(System.nanoTime() / 1_000_000), clock) {
    do {
      value = clock.seconds(System.nanoTime() / 1_000_000)
      if (!clock.running || value == 0L) break
      delay(150)
    } while (true)
  }
  Text(stringResource(R.string.period_time, seconds / 60, seconds % 60, clock.period), color = Gray, fontSize = LigaType.caption)
}

@Composable
private fun CornerName(athlete: Athlete?, accent: Color, modifier: Modifier) {
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.size(Dimens.largeAvatar).clip(CircleShape).background(Field).border(Dimens.ring, accent, CircleShape),
      contentAlignment = Alignment.Center) {
      if (athlete?.photoUrl != null) AsyncImage(media(athlete.photoUrl), null,
        Modifier.padding(Dimens.ring).fillMaxSize().clip(CircleShape), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
      else Text(athlete?.let { it.firstName.take(1) + it.lastName.take(1) } ?: "—", fontSize = LigaType.body)
    }
    Text(athlete?.lastName ?: "—", fontSize = LigaType.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(athlete?.school.orEmpty(), color = Gray, fontSize = LigaType.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
internal fun ExpandedMat(state: BroadcastState, mat: BroadcastMat, playback: Playback?, hidden: Boolean,
  fullscreen: (Boolean) -> Unit, sound: (Int) -> Unit, grid: () -> Unit, open: (Int) -> Unit, card: (Bout) -> Unit) {
  val others = state.broadcast?.mats.orEmpty().filter { it.number != mat.number }
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val otherWidth = (maxWidth - Dimens.gutter) / 3
    val height = if (hidden) maxHeight else (maxHeight - if (others.isEmpty()) Dimens.matDetailsHeight else Dimens.matDetailsWithQueueHeight).coerceAtLeast(Dimens.expandedMinHeight)
    Column(if (hidden) Modifier.fillMaxSize() else Modifier.verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
      Box(Modifier.fillMaxWidth().height(height).clip(if (hidden) RectangleShape else LigaShapes.card).background(RaisedPanel)) {
        val video = mat.video
        if (video == null || playback == null) NoVideo(mat) else {
          var controls by remember(playback) { mutableStateOf(false) }
          val failure = playback.failure
          if (failure == null) {
            Box(Modifier.fillMaxSize().clickable { controls = !controls }) {
              PlayerBox(video, playback, hidden, { fullscreen(!hidden) }, controls = controls || hidden, volume = false)
            }
            if (!hidden) {
              Row(Modifier.padding(Dimens.medium).background(Red, CircleShape).padding(horizontal = Dimens.small, vertical = Dimens.tiny),
                verticalAlignment = Alignment.CenterVertically) {
                Glyph("dot", null, Panel, size = Dimens.dot)
                Text(stringResource(R.string.live_label), color = Panel, fontSize = LigaType.caption)
              }
              IconButton({ sound(mat.number) }, Modifier.align(Alignment.BottomStart)
                .padding(start = Dimens.medium, bottom = if (controls) Dimens.soundInset else Dimens.medium).background(Panel, CircleShape)) {
                Glyph(if (state.muted) "mute" else "volume", stringResource(if (state.muted) R.string.unmute else R.string.mute))
              }
            }
          } else Column(Modifier.align(Alignment.Center)) {
            VideoErrorContent(failure, playback::retry)
            if (hidden) TextButton({ fullscreen(false) }) { Text(stringResource(R.string.return_button), color = Panel) }
          }
        }
      }
      if (!hidden) {
        ScoreLine(mat)
        Row(horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
          OutlinedButton(grid, Modifier.weight(1f).height(Dimens.buttonHeight), border = BorderStroke(Dimens.stroke, Outline)) {
            Glyph("arrow_right", null)
            Text(stringResource(R.string.to_grid), color = Ink)
          }
          OutlinedButton({ mat.current?.let(card) }, Modifier.weight(1f).height(Dimens.buttonHeight), enabled = mat.current != null,
            contentPadding = PaddingValues(Dimens.tiny), border = BorderStroke(Dimens.stroke, Outline)) {
            Text(stringResource(R.string.bout_card), color = if (mat.current == null) Gray else Ink)
          }
        }
        if (others.isNotEmpty()) {
          Text(stringResource(R.string.other_mats), fontSize = LigaType.caption, color = Gray, letterSpacing = LigaType.tracking)
          Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
            others.forEach { item ->
              Box(Modifier.width(otherWidth).height(Dimens.matSwitchHeight).clip(LigaShapes.field)
                .background(Field).clickable { open(item.number) }, contentAlignment = Alignment.Center) {
                Text(item.current?.score?.let { stringResource(R.string.mat_with_score, item.number, it.red, it.blue) }
                  ?: stringResource(R.string.mat_title, item.number), fontSize = LigaType.caption)
              }
            }
          }
        }
        Row(Modifier.fillMaxWidth().background(Field, CircleShape).padding(horizontal = Dimens.section, vertical = Dimens.compact),
          verticalAlignment = Alignment.CenterVertically) {
          Glyph("chat", null)
          Text(stringResource(R.string.broadcast_chat), Modifier.weight(1f), fontSize = LigaType.label)
          Glyph("down", null)
        }
      }
    }
  }
}
