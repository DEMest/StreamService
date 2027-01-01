package ru.ligalive.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp

@Composable
internal fun VideoPlaceholder(
  message: String, score: String? = null, inset: Dp = Dimens.small, grid: Boolean = false
) {
  BoxWithConstraints(
    Modifier.fillMaxSize().background(Field).drawBehind {
      val radius = size.minDimension * .52f
      val stroke = Stroke(radius * .24f)
      drawCircle(Red.copy(alpha = .14f), radius, Offset(0f, size.height), style = stroke)
      drawCircle(Blue.copy(alpha = .13f), radius, Offset(size.width, 0f), style = stroke)
    }.padding(horizontal = inset),
    contentAlignment = Alignment.Center
  ) {
    // В сетке номер ковра и счёт уже наложены поверх плитки.
    if (grid && score != null && maxHeight < Dimens.tileMinHeight * 2) return@BoxWithConstraints
    val compact = maxWidth < Dimens.largeAvatar * 3 || maxHeight < Dimens.tileMinHeight * 2
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
      if (score != null && !grid) {
        Text(score, color = Ink, fontSize = if (compact) LigaType.body else LigaType.title, fontWeight = Extra)
      } else if (!compact) {
        Brand()
      }
      Text(message, color = Ink, fontSize = if (compact) LigaType.caption else LigaType.body,
        fontWeight = Bold, textAlign = TextAlign.Center)
    }
  }
}
