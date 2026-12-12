package ru.ligalive.android.ui.broadcast

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import ru.ligalive.android.domain.model.BroadcastMat
import ru.ligalive.android.ui.*

@Composable
internal fun ReturnToLive(mat: BroadcastMat, playback: Playback?, open: () -> Unit) {
  Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)
    .clip(MatShape).background(Field).clickable(onClick = open).padding(8.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    val preview = Modifier.size(52.dp, 36.dp)
    if (mat.video != null && playback != null && playback.failure == null) {
      val shape = RoundedCornerShape(8.dp)
      Box(preview.clip(shape).background(Ink).border(2.dp, Red, shape)) {
        PlayerBox(mat.video, playback, false, {}, controls = false)
        if (!playback.ready) Asset("preview", Modifier.fillMaxSize())
      }
    } else Asset("preview", preview)
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Asset("indicator", Modifier.size(6.dp))
        Text("эфир", color = Red, fontSize = 12.sp)
      }
      val score = mat.current?.score
      Text("ковёр ${mat.number}" + (score?.let { " · ${it.red} : ${it.blue}" } ?: ""),
        fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    Button(open, Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 16.dp)) {
      Text("Вернуться в эфир", fontSize = 14.sp)
    }
  }
}
