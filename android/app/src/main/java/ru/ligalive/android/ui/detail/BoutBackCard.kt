package ru.ligalive.android.ui.detail

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.*
import coil.compose.AsyncImage
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalContext
import coil.decode.SvgDecoder
import coil.request.ImageRequest
import androidx.compose.ui.text.style.TextAlign
import java.net.URI

@Composable
internal fun BoutBackCard(
  bout: Bout, moments: Moments, retry: () -> Unit, play: (Long) -> Unit, flip: () -> Unit
) {
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Badge(bout)
    Text("${bout.redAthlete?.lastName ?: "—"}  ${bout.score.red} : ${bout.score.blue}  ${bout.blueAthlete?.lastName ?: "—"}",
      Modifier.align(Alignment.CenterHorizontally), textAlign = TextAlign.Center, fontSize = 16.sp)
    Text("ЛУЧШИЕ МОМЕНТЫ", Modifier.align(Alignment.CenterHorizontally), color = Gold,
      fontSize = 11.sp, fontWeight = Bold, letterSpacing = 0.6.sp)
    when (moments) {
      Moments.Idle, Moments.Loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
      Moments.Failed -> Hint("Не удалось загрузить моменты", retry)
      is Moments.Ready -> when {
        bout.recording == null -> Hint("Запись недоступна")
        moments.items.isEmpty() -> Primary("Смотреть полную запись") { play(0L) }
        else -> HighlightGrid(moments.items, play)
      }
    }
    bout.partner?.let { PartnerBlock(it, true) }
    Column(Modifier.align(Alignment.End).clip(RoundedCornerShape(12.dp)).clickable(onClick = flip),
      horizontalAlignment = Alignment.CenterHorizontally) {
      Box(Modifier.size(44.dp).background(Color(0xFF2A2E38), CircleShape), contentAlignment = Alignment.Center) {
        Glyph("return_video", null)
      }
      Text("к видео", fontSize = 11.sp)
    }
  }
}

@Composable
private fun HighlightGrid(items: List<Highlight>, play: (Long) -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    items.chunked(3).forEach { row ->
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        row.forEach { moment ->
          Column(Modifier.weight(1f).heightIn(min = 88.dp).clip(RoundedCornerShape(12.dp))
            .background(Field).clickable { play(moment.offsetMs) },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically)) {
            Glyph("play", "Смотреть момент")
            Text("+${moment.points} · ${moment.offsetMs.clock()}", fontSize = 12.sp)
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
  Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp, if (withLink) Alignment.CenterHorizontally else Alignment.Start)) {
    val context = LocalContext.current
    val logo = remember(partner.logoUrl, context) {
      ImageRequest.Builder(context).data(media(partner.logoUrl)).decoderFactory(SvgDecoder.Factory()).build()
    }
    AsyncImage(logo, null, Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)).background(Field))
    Column {
      Text("ПАРТНЁР ТУРНИРА", fontSize = 11.sp, color = Red)
      Text(partner.text)
    }
  }
  val url = partner.link?.let(::media)
  if (withLink && url != null && isPartnerUrl(url)) {
    Primary("На канал партнёра") {
      failed = runCatching { browser.openUri(url) }.isFailure
    }
    if (failed) Hint("Не удалось открыть ссылку")
  }
}

internal fun isPartnerUrl(url: String) = runCatching {
  val uri = URI(url)
  uri.scheme?.lowercase() in setOf("https", "http") && !uri.host.isNullOrBlank() && uri.userInfo == null
}.getOrDefault(false)
