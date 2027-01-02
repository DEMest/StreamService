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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ScorePanel(mat: BroadcastMat, audible: Boolean, compact: Boolean = false) {
  var expanded by remember(mat.number) { mutableStateOf(false) }
  val action = if (compact) Modifier.clip(LigaShapes.card)
    .clickable(onClickLabel = stringResource(R.string.open_scoreboard)) { expanded = true } else Modifier
  if (expanded && compact) {
    ModalBottomSheet(onDismissRequest = { expanded = false }, containerColor = Panel,
      sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
      Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = Dimens.gutter)) {
        ScorePanel(mat, audible)
      }
    }
  }
  Column(Modifier.fillMaxWidth().padding(bottom = Dimens.small).then(action).background(Panel, LigaShapes.card)
    .border(Dimens.stroke, Outline, LigaShapes.card).padding(if (compact) Dimens.small else Dimens.medium),
    verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text(stringResource(if (audible) R.string.sound_on else R.string.sound_off, mat.number),
        Modifier.weight(1f), color = Blue, fontSize = LigaType.caption, letterSpacing = LigaType.tracking)
      if (compact) {
        Text(stringResource(R.string.scoreboard), fontSize = LigaType.label, fontWeight = Bold)
        Glyph("arrow_right", null, size = Dimens.smallIcon)
      }
    }
    ScoreLine(mat, compact)
    if (!compact) mat.upcoming.forEach { row ->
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
private fun ScoreLine(mat: BroadcastMat, compact: Boolean = false) {
  val bout = mat.current
  if (bout == null) {
    Text(stringResource(R.string.waiting_bout), color = Gray)
    return
  }
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    CornerName(bout.redAthlete, RedCorner, Modifier.weight(1f), compact)
    Column(Modifier.weight(1.3f), horizontalAlignment = Alignment.CenterHorizontally) {
      Text(stringResource(R.string.score, bout.score.red, bout.score.blue), fontSize = LigaType.heading, fontWeight = Bold)
      mat.clock?.let { PeriodTimer(it) }
    }
    CornerName(bout.blueAthlete, BlueCorner, Modifier.weight(1f), compact)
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
private fun CornerName(athlete: Athlete?, accent: Color, modifier: Modifier, compact: Boolean) {
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
    if (!compact) Box(Modifier.size(Dimens.largeAvatar).clip(CircleShape).background(Field).border(Dimens.ring, accent, CircleShape),
      contentAlignment = Alignment.Center) {
      if (athlete?.photoUrl != null) AsyncImage(media(athlete.photoUrl), null,
        Modifier.padding(Dimens.ring).fillMaxSize().clip(CircleShape), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
      else Text(athlete?.let { it.firstName.take(1) + it.lastName.take(1) } ?: "—", fontSize = LigaType.body)
    }
    Text(athlete?.lastName ?: "—", color = if (compact) accent else Ink, fontSize = LigaType.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(athlete?.school.orEmpty(), color = Gray, fontSize = LigaType.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
internal fun ExpandedMat(state: BroadcastState, mat: BroadcastMat, playback: Playback?, hidden: Boolean,
  fullscreen: (Boolean) -> Unit, sound: (Int) -> Unit, grid: () -> Unit, open: (Int) -> Unit, card: (Bout) -> Unit) {
  val room = state.broadcast?.let { chatFor(it.eventId, mat.video) }
  var chatOpen by remember(room) { mutableStateOf(false) }
  if (chatOpen && room != null && !hidden) DiscussionSheet(room, { chatOpen = false })
  val others = state.broadcast?.mats.orEmpty().filter { it.number != mat.number }
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val wide = !hidden && maxWidth >= Dimens.wideLayout && maxWidth > maxHeight
    val detailsWidth = if (wide) Dimens.sidePanelWidth else minOf(maxWidth, Dimens.contentMax)
    val otherWidth = (detailsWidth - Dimens.gutter) / 3
    val videoPane: @Composable (Modifier) -> Unit = { modifier ->
      Box(modifier.clip(if (hidden) RectangleShape else LigaShapes.card).background(RaisedPanel)) {
        val video = mat.video
        if (video == null || playback == null) NoVideo(mat) else {
          val failure = playback.failure
          if (failure == null) {
            val cameras = state.broadcast?.mats.orEmpty().filter { it.video != null }
            PlayerBox(video, playback, hidden, { fullscreen(!hidden) }, sound = { sound(mat.number) },
              switchMat = if (!hidden || cameras.size < 2) null else { step ->
                val index = cameras.indexOfFirst { it.number == mat.number }
                open(cameras[(index + step + cameras.size) % cameras.size].number)
              })
            if (!hidden) {
              Row(Modifier.padding(Dimens.medium).background(Red, CircleShape).padding(horizontal = Dimens.small, vertical = Dimens.tiny),
                verticalAlignment = Alignment.CenterVertically) {
                Glyph("dot", null, Panel, size = Dimens.dot)
                Text(stringResource(R.string.live_label), color = Panel, fontSize = LigaType.caption)
              }
            }
          } else Column(Modifier.align(Alignment.Center)) {
            VideoErrorContent(failure, playback::retry)
            if (hidden) TextButton({ fullscreen(false) }) { Text(stringResource(R.string.return_button), color = Panel) }
          }
        }
      }
    }
    val details: @Composable () -> Unit = {
      Column(Modifier.width(detailsWidth), verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
        ScoreLine(mat)
        Row(horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
          OutlinedButton(grid, Modifier.weight(1f).heightIn(min = Dimens.buttonHeight), contentPadding = PaddingValues(Dimens.tiny), border = BorderStroke(Dimens.stroke, Outline)) {
            Glyph("arrow_right", null)
            Text(stringResource(R.string.to_grid), color = Ink)
          }
          OutlinedButton({ mat.current?.let(card) }, Modifier.weight(1f).heightIn(min = Dimens.buttonHeight), enabled = mat.current != null,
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
        if (room != null) Row(Modifier.fillMaxWidth().clip(CircleShape).background(Field)
          .clickable { chatOpen = true }.heightIn(min = Dimens.buttonHeight).padding(horizontal = Dimens.section, vertical = Dimens.compact),
          verticalAlignment = Alignment.CenterVertically) {
          Glyph("chat", null)
          Text(stringResource(R.string.broadcast_chat), Modifier.weight(1f), fontSize = LigaType.label)
          Glyph("down", null)
        }
      }
    }
    when {
      hidden -> videoPane(Modifier.fillMaxSize())
      wide -> Row(horizontalArrangement = Arrangement.spacedBy(Dimens.gutter)) {
        videoPane(Modifier.weight(1f).fillMaxHeight())
        Box(Modifier.verticalScroll(rememberScrollState())) { details() }
      }
      else -> Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
        videoPane(Modifier.fillMaxWidth().height((this@BoxWithConstraints.maxWidth * 9 / 16).coerceAtLeast(Dimens.expandedMinHeight)))
        details()
      }
    }
  }
}
