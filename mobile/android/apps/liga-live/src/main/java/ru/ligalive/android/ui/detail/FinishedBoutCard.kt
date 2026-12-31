package ru.ligalive.android.ui.detail

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import coil.compose.AsyncImage
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.*

@Composable
internal fun ArchiveFooter(live: Bout?, onLive: (Bout) -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.tight)) {
    Row(Modifier.background(Field, CircleShape), verticalAlignment = Alignment.CenterVertically) {
      Text(stringResource(R.string.stream), Modifier.background(Ink, LigaShapes.leadingTab)
        .padding(Dimens.medium, Dimens.small), color = Panel, fontSize = LigaType.bodySmall, fontWeight = Bold)
      Text(stringResource(R.string.media_agent), Modifier.clickable(enabled = false) {}.padding(Dimens.medium, Dimens.small), color = Gray, fontSize = LigaType.bodySmall)
    }
    Text(stringResource(R.string.stage_two), color = Gray, fontSize = LigaType.caption)
  }
  if (live != null) {
    Row(Modifier.fillMaxWidth().background(Panel, LigaShapes.card).padding(Dimens.small),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
      val preview = live.thumbnailUrl?.let(::media)
      if (preview == null) Asset("preview", Modifier.size(Dimens.previewWidth, Dimens.previewHeight)) else AsyncImage(preview, null, Modifier.size(Dimens.previewWidth, Dimens.previewHeight).clip(LigaShapes.preview).border(Dimens.stroke, Red, LigaShapes.preview))
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Glyph("indicator", null, Red, Dimens.dot)
          Text(" " + stringResource(R.string.live), color = Red, fontSize = LigaType.label)
        }
        Text(stringResource(R.string.mat_score, live.venueNumber.toString(), live.score.red, live.score.blue), fontSize = LigaType.bodySmall)
      }
      Button({ onLive(live) }, contentPadding = PaddingValues(horizontal = Dimens.medium)) {
        Text(stringResource(R.string.back_to_live), color = Panel)
      }
    }
  }
}
