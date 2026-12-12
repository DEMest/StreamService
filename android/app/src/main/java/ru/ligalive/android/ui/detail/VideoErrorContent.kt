package ru.ligalive.android.ui.detail

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.*
import ru.ligalive.android.ui.*

@Composable
internal fun VideoErrorContent(failure: VideoFailure, retry: () -> Unit) {
  Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Glyph("error", null)
    Text(if (failure == VideoFailure.Network) "Слабый интернет" else "Видео недоступно",
      fontWeight = Extra, fontSize = 16.sp)
    Text("Видео не загрузилось", color = Gray, fontSize = 13.sp)
    OutlinedButton(retry, Modifier.height(48.dp), border = BorderStroke(1.dp, Gold)) {
      Text("Повторить", color = Color.White)
    }
  }
}
