package ru.ligalive.android.ui.detail

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import ru.ligalive.android.R
import ru.ligalive.android.ui.*

@Composable
internal fun VideoErrorContent(failure: VideoFailure, retry: () -> Unit) {
  Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
    Glyph("error", null, Panel)
    Text(stringResource(if (failure == VideoFailure.Network) R.string.video_network else R.string.video_unavailable),
      color = Panel, fontWeight = Extra, fontSize = LigaType.bodyLarge)
    Text(stringResource(R.string.video_failed), color = Outline, fontSize = LigaType.bodySmall)
    OutlinedButton(retry, Modifier.height(Dimens.buttonHeight), border = BorderStroke(Dimens.stroke, Outline)) {
      Text(stringResource(R.string.retry), color = Color.White)
    }
  }
}
