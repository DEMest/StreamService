package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import coil.compose.AsyncImage
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Bout

internal val Ice = Color(0xFFBEDAFF)
private const val Clinch = "file:///android_asset/clinch-v2.webp"

// Палитра и дисциплины из components/afisha/design.ts.
internal data class PosterStyle(val tint: Color, val art: String?, val text: Color = Ink)

internal fun posterStyle(sport: String): PosterStyle {
  val name = sport.lowercase().replace('ё', 'е')
  fun matches(pattern: String) = Regex(pattern).containsMatchIn(name)
  return when {
    matches("дзюдо|judo") -> PosterStyle(Color(0xFF2348E8), "judo", Panel)
    matches("самбо|sambo") -> PosterStyle(Color(0xFFF5F4ED), "sambo")
    matches("бокс|boxing") && !matches("кикбокс|тайск|kickbox") -> PosterStyle(Color(0xFFF8CF34), "boxing")
    matches("тх[еэ]квондо|таэквондо|taekwondo") -> PosterStyle(Color(0xFFB8E3C9), "taekwondo")
    matches("женск.*борьб|борьб.*женщин|women.?s wrestling|\\bww\\b") -> PosterStyle(Color(0xFFD8C6FF), "freestyle")
    matches("греко|классическ.*борьб|greco|\\bgr\\b") -> PosterStyle(Color(0xFFF8CF34), "clinch")
    matches("вольн.*борьб|борьб.*вольн|freestyle|\\bfs\\b") -> PosterStyle(Color(0xFFFF4A26), "throw")
    matches("борьб|wrestling") -> PosterStyle(Ice, "duel")
    else -> PosterStyle(RaisedPanel, null, Panel)
  }
}

@Composable
internal fun WelcomeArt() {
  Box(Modifier.fillMaxWidth().heightIn(max = Dimens.posterMax).aspectRatio(2f)
    .clip(LigaShapes.video).background(Ice)) {
    Arena(Blue, Modifier.fillMaxSize())
    AsyncImage(Clinch, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit,
      alignment = Alignment.BottomCenter)
  }
}

@Composable
private fun Arena(color: Color, modifier: Modifier) {
  Canvas(modifier) {
    rotate(-30f) {
      for (factor in listOf(.93f, .64f, .32f)) {
        val width = minOf(size.width, size.height * 1.5f) * factor
        val height = width / 1.7f
        drawOval(color, center - Offset(width / 2, height / 2), Size(width, height),
          style = Stroke(size.minDimension * .034f))
      }
    }
  }
}

@Composable
internal fun Ticket(bout: Bout) {
  Ticket(bout.title, bout.sport, listOfNotNull(
    bout.venueNumber?.let { stringResource(R.string.mat_title, it.toString()) },
    bout.weightClass, bout.stage).joinToString(" · ")) { Status(bout) }
}

@Composable
internal fun Ticket(
  title: String, sport: String, caption: String, onOverflow: (Boolean) -> Unit = {},
  badge: @Composable () -> Unit
) {
  val style = remember(sport) { posterStyle(sport) }
  val art = style.art
  var missing by remember(art) { mutableStateOf(false) }
  Column(Modifier.fillMaxWidth().clip(LigaShapes.card).background(style.tint)) {
    BoxWithConstraints(Modifier.fillMaxWidth().aspectRatio(2.35f)) {
      val compact = maxWidth < Dimens.compactPoster
      val image = Modifier.align(Alignment.CenterEnd).fillMaxHeight().fillMaxWidth(.48f)
      if (missing && (art == "throw" || art == "duel")) {
        AsyncImage(Clinch, null, image, alignment = Alignment.BottomCenter, contentScale = ContentScale.Fit)
      } else if (art == null || missing) Arena(style.text, image)
      else AsyncImage(if (art == "clinch") Clinch else media("/static/afisha-art-v1/$art.webp"),
        null, image, alignment = Alignment.BottomCenter, contentScale = ContentScale.Fit,
        onError = { missing = true })
      Column(Modifier.fillMaxWidth(.51f).fillMaxHeight().padding(start = Dimens.gutter, top = Dimens.medium)) {
        Text(sport.uppercase(), color = style.text, fontSize = LigaType.caption,
          fontFamily = FontFamily.Monospace, fontWeight = Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
          Text(title.uppercase(), Modifier.clearAndSetSemantics { text = AnnotatedString(title) },
            color = style.text, fontFamily = FontFamily.SansSerif,
            fontWeight = androidx.compose.ui.text.font.FontWeight.Black,
            fontSize = if (compact) LigaType.bodyLarge else LigaType.title,
            lineHeight = if (compact) LigaType.boutTitle else LigaType.title, letterSpacing = LigaType.headingTracking, maxLines = 3,
            overflow = TextOverflow.Ellipsis, onTextLayout = { onOverflow(it.hasVisualOverflow) })
        }
      }
    }
    Canvas(Modifier.fillMaxWidth()) {
      drawLine(style.text.copy(alpha = .55f), Offset.Zero, Offset(size.width, 0f),
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(Dimens.tiny.toPx(), Dimens.ring.toPx())))
      drawCircle(Panel, Dimens.small.toPx(), Offset.Zero)
      drawCircle(Panel, Dimens.small.toPx(), Offset(size.width, 0f))
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = Dimens.gutter).heightIn(min = Dimens.action),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
      badge()
      Text(caption, Modifier.weight(1f), fontWeight = Bold, color = style.text,
        fontSize = LigaType.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
      Glyph("arrow_right", null, style.text, Dimens.smallIcon)
    }
  }
}
