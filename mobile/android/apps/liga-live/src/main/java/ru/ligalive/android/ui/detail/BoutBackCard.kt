package ru.ligalive.android.ui.detail

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import coil.compose.AsyncImage
import coil.decode.SvgDecoder
import coil.request.ImageRequest
import java.net.URI
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

@Composable
internal fun BoutBackCard(
  bout: Bout, moments: Moments, retry: () -> Unit, play: (Long) -> Unit, flip: () -> Unit
) {
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Dimens.section)) {
    Badge(bout)
    Text(stringResource(R.string.bout_result, bout.redAthlete?.lastName ?: "—",
      bout.score.red, bout.score.blue, bout.blueAthlete?.lastName ?: "—"),
      Modifier.align(Alignment.CenterHorizontally), textAlign = TextAlign.Center, fontSize = LigaType.bodyLarge)
    Text(stringResource(R.string.highlights), Modifier.align(Alignment.CenterHorizontally), color = Blue,
      fontSize = LigaType.caption, fontWeight = Bold, letterSpacing = LigaType.tracking)
    when (moments) {
      Moments.Idle, Moments.Loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
      Moments.Failed -> Hint(stringResource(R.string.highlights_failed), retry)
      is Moments.Ready -> when {
        bout.recording == null -> Hint(stringResource(R.string.recording_unavailable))
        moments.items.isEmpty() -> Primary(stringResource(R.string.watch_full)) { play(0L) }
        else -> HighlightGrid(moments.items, play)
      }
    }
    bout.partner?.let { PartnerBlock(it, true) }
    Column(Modifier.align(Alignment.End).clip(LigaShapes.field).clickable(onClick = flip),
      horizontalAlignment = Alignment.CenterHorizontally) {
      Box(Modifier.size(Dimens.action).background(RaisedPanel, CircleShape), contentAlignment = Alignment.Center) {
        Glyph("return_video", null, Panel)
      }
      Text(stringResource(R.string.to_video), fontSize = LigaType.caption)
    }
  }
}

@Composable
private fun HighlightGrid(items: List<Highlight>, play: (Long) -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
    items.chunked(3).forEach { row ->
      Row(horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
        row.forEach { moment ->
          Column(Modifier.weight(1f).heightIn(min = Dimens.highlightMinHeight).clip(LigaShapes.field)
            .background(Field).clickable { play(moment.offsetMs) },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Dimens.small, Alignment.CenterVertically)) {
            Glyph("play", stringResource(R.string.watch_highlight))
            Text(stringResource(R.string.highlight_points, moment.points, moment.offsetMs.clock()), fontSize = LigaType.label)
          }
        }
        repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
      }
    }
  }
}

@Composable
internal fun PartnerBlock(partner: Partner, withLink: Boolean) {
  val browser = LocalUriHandler.current
  var failed by remember(partner.link) { mutableStateOf(false) }
  Row(Modifier.fillMaxWidth().padding(vertical = Dimens.tight), verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Dimens.medium, if (withLink) Alignment.CenterHorizontally else Alignment.Start)) {
    val context = LocalContext.current
    val logo = remember(partner.logoUrl, context) {
      ImageRequest.Builder(context).data(media(partner.logoUrl)).decoderFactory(SvgDecoder.Factory()).build()
    }
    AsyncImage(logo, null, Modifier.size(Dimens.avatar).clip(LigaShapes.preview).background(Field))
    Column {
      Text(stringResource(R.string.partner), fontSize = LigaType.caption, color = Red)
      Text(partner.text)
    }
  }
  val url = partner.link?.let(::media)
  if (withLink && url != null && isPartnerUrl(url)) {
    Primary(stringResource(R.string.partner_channel)) {
      failed = runCatching { browser.openUri(url) }.isFailure
    }
    if (failed) Hint(stringResource(R.string.link_failed))
  }
}

internal fun isPartnerUrl(url: String) = runCatching {
  val uri = URI(url)
  uri.scheme?.lowercase() in setOf("https", "http") && !uri.host.isNullOrBlank() && uri.userInfo == null
}.getOrDefault(false)
