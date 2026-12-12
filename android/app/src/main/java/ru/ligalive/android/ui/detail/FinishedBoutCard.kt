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


@Composable
internal fun ArchiveFooter(live: Bout?, onLive: (Bout) -> Unit) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    Row(Modifier.background(Field, CircleShape), verticalAlignment = Alignment.CenterVertically) {
      Text("Трансляция", Modifier.background(Gold, RoundedCornerShape(topStart = 20.dp, bottomStart = 20.dp))
        .padding(12.dp, 8.dp), color = Ink, fontSize = 13.sp, fontWeight = Bold)
      Text("Медиаагент", Modifier.clickable(enabled = false) {}.padding(12.dp, 8.dp), color = Gray, fontSize = 13.sp)
    }
    Text("этап 2", color = Gray, fontSize = 11.sp)
  }
  if (live != null) {
    Row(Modifier.fillMaxWidth().background(Panel, RoundedCornerShape(16.dp)).padding(8.dp),
      verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      val preview = live.thumbnailUrl?.let(::media)
      if (preview == null) Asset("preview", Modifier.size(52.dp, 36.dp)) else AsyncImage(preview, null, Modifier.size(52.dp, 36.dp).clip(RoundedCornerShape(8.dp)).border(1.dp, Red, RoundedCornerShape(8.dp)))
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Glyph("indicator", null, Red, 6)
          Text(" эфир", color = Red, fontSize = 12.sp)
        }
        Text("ковёр ${live.venueNumber} · ${live.score.red} : ${live.score.blue}", fontSize = 13.sp)
      }
      Button({ onLive(live) }, contentPadding = PaddingValues(horizontal = 12.dp)) {
        Text("Вернуться в эфир", color = Ink)
      }
    }
  }
}
