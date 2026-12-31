package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import java.time.*
import java.time.format.DateTimeFormatter
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*

@Composable
private fun Overview(event: Tournament, watch: (Int?) -> Unit, actions: @Composable () -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
    Text(event.title, fontWeight = Extra, fontSize = LigaType.heading, letterSpacing = LigaType.headingTracking)
    Text(event.dates() + "  " + event.hours, color = Blue, fontWeight = Bold)
    Column(Modifier.fillMaxWidth().background(Field, LigaShapes.card).padding(Dimens.gutter),
      verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
      Text(stringResource(R.string.catalog_about), fontWeight = Extra, fontSize = LigaType.boutTitle)
      val place = listOfNotNull(event.location, event.address).filter { it.isNotBlank() }.joinToString()
      Text(place.ifBlank { stringResource(R.string.catalog_location) })
      val level = when (event.level) {
        "international" -> stringResource(R.string.catalog_international)
        "regional" -> stringResource(R.string.catalog_regional)
        "local" -> stringResource(R.string.catalog_local)
        else -> null
      }
      Text(listOfNotNull(level, event.sport, event.ages).filter { it.isNotBlank() }.joinToString(" · "), color = Gray)
      Text(listOfNotNull(event.participants?.let { stringResource(R.string.catalog_participants, it) },
        stringResource(R.string.catalog_bouts, event.bouts),
        stringResource(R.string.catalog_mats, event.mats.size).takeIf { event.mats.isNotEmpty() }).joinToString("   /   "),
        fontSize = LigaType.bodySmall, fontWeight = Bold)
    }
    actions()
    if (event.unavailable) Hint(stringResource(R.string.catalog_unavailable))
    if (event.live > 0) {
      Primary(stringResource(R.string.catalog_grid, event.live)) { watch(null) }
      Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
        event.mats.filter { it.streaming }.forEach { mat ->
          OutlinedButton({ watch(mat.number) }) {
            Glyph("play", null, Red, Dimens.smallIcon)
            Text(mat.name ?: stringResource(R.string.mat_title, mat.number.toString()))
          }
        }
      }
    }
    val handler = LocalUriHandler.current
    event.documents.forEach { (name, url) ->
      TextButton({ runCatching { handler.openUri(url) } }) { Text("$name ↗", color = Blue) }
    }
  }
}

internal fun LazyListScope.tournamentDetails(
  event: Tournament, rows: List<TournamentRow>, selection: Selection, choose: (Selection) -> Unit,
  watch: (Int?) -> Unit, open: (Bout) -> Unit, actions: @Composable () -> Unit
) {
  item { Overview(event, watch, actions) }
  if (event.sections.isEmpty()) return
  val active = selection.section.takeIf { it in event.sections } ?: event.sections.first()
  item {
    val sections = linkedMapOf("schedule" to stringResource(R.string.catalog_schedule),
      "matches" to stringResource(R.string.catalog_matches),
      "results" to stringResource(R.string.catalog_results),
      "recordings" to stringResource(R.string.catalog_recordings, event.recordings))
    Chips(sections.filterKeys { it in event.sections }, active) { choose(Selection(it)) }
  }
  val protocol = active != "recordings" && (!event.local || event.categories.isNotEmpty())
  if (protocol && event.categories.isNotEmpty()) item {
    Chips(event.categories, selection.category ?: event.categories.keys.first()) { choose(selection.copy(category = it)) }
  }
  if (!protocol && event.mats.isNotEmpty()) item {
    Chips(mapOf("" to stringResource(R.string.catalog_all_mats)) + event.mats.associate { it.number.toString() to (it.name ?: "№ ${it.number}") },
      selection.mat?.toString().orEmpty()) { choose(selection.copy(mat = it.toIntOrNull())) }
  }
  val zone = runCatching { ZoneId.of(event.zone ?: "UTC") }.getOrDefault(ZoneOffset.UTC)
  val format = DateTimeFormatter.ofPattern("dd.MM · HH:mm").withZone(zone)
  if (active == "schedule") item {
    Text(stringResource(R.string.catalog_timezone, zone), color = Gray, fontSize = LigaType.bodySmall)
  }
  items(rows) { row ->
    val bout = row.bout
    val action = if (bout != null) Modifier.clickable { open(bout) } else Modifier
    Column(Modifier.fillMaxWidth().clip(LigaShapes.card).border(Dimens.stroke, Outline, LigaShapes.card)
      .then(action).padding(Dimens.medium), verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
        if (bout != null) Status(bout)
        Text(listOfNotNull(row.time?.let(format::format), row.label.takeIf { it.isNotBlank() },
          bout?.venueNumber?.let { stringResource(R.string.mat_title, it.toString()) }, bout?.weightClass, bout?.stage).joinToString(" · "),
          Modifier.weight(1f), color = Gray, fontSize = LigaType.bodySmall)
        if (bout?.video != null) Glyph("play", stringResource(R.string.catalog_watch), Blue)
      }
      if (bout != null) ScoreRow(bout) else Text(row.result, fontWeight = Bold)
    }
  }
}
