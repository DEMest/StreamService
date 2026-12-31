package ru.ligalive.android.ui.broadcast

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.BroadcastMat
import ru.ligalive.android.ui.*

@Composable
internal fun ReturnToLive(mat: BroadcastMat, playback: Playback?, open: () -> Unit) {
  BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
    val narrow = maxWidth < Dimens.dockMax
    Row(Modifier.widthIn(max = Dimens.contentMax).fillMaxWidth().padding(horizontal = Dimens.gutter, vertical = Dimens.tiny)
      .clip(LigaShapes.card).background(Field).clickable(onClick = open).padding(Dimens.small),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.tight)) {
      val preview = Modifier.size(Dimens.previewWidth, Dimens.previewHeight)
      if (mat.video != null && playback != null && playback.failure == null) {
        val shape = LigaShapes.preview
        Box(preview.clip(shape).background(Ink).border(Dimens.activeStroke, Red, shape)) {
          PlayerBox(mat.video, playback, false, {}, controls = false)
          if (!playback.ready) Asset("preview", Modifier.fillMaxSize())
        }
      } else Asset("preview", preview)
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Dimens.activeStroke)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.compact)) {
          Asset("indicator", Modifier.size(Dimens.compact))
          Text(stringResource(R.string.live), color = Red, fontSize = LigaType.label)
        }
        val score = mat.current?.score
        Text(score?.let { stringResource(R.string.mat_score, mat.number, it.red, it.blue) }
          ?: stringResource(R.string.mat_short, mat.number),
          fontSize = LigaType.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
      if (narrow) {
        IconButton(open) { Glyph("arrow_right", stringResource(R.string.back_to_live)) }
      } else Button(open, Modifier.heightIn(min = Dimens.buttonHeight), contentPadding = PaddingValues(horizontal = Dimens.gutter)) {
        Text(stringResource(R.string.back_to_live), fontSize = LigaType.body)
      }
    }
  }
}
