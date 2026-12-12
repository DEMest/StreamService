package ru.ligalive.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.*
import androidx.compose.ui.unit.*
import coil.compose.AsyncImage
import coil.decode.SvgDecoder
import coil.request.ImageRequest
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.R

val Gold = Color(0xFFF7D154)
val Ink = Color(0xFF0D0E10)
val Panel = Color(0xFF16181D)
val Field = Color(0xFF1F2229)
val Gray = Color(0xFF8E95A2)
val Green = Color(0xFF2EBA75)
val Red = Color(0xFFE53935)
val Extra = FontWeight.ExtraBold
val Bold = FontWeight.Bold

@OptIn(ExperimentalTextApi::class)
private val manrope = FontFamily(listOf(400, 500, 600, 700, 800).map {
  Font(R.font.manrope, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it)))
})

@Composable
fun LigaTheme(content: @Composable () -> Unit) {
  MaterialTheme(colorScheme = darkColorScheme(
    primary = Gold, onPrimary = Ink, background = Ink, surface = Panel, onSurface = Color.White
  )) {
    CompositionLocalProvider(LocalTextStyle provides androidx.compose.ui.text.TextStyle(
      fontFamily = manrope, fontWeight = FontWeight.Medium, fontSize = 14.sp
    ), content = content)
  }
}

@Composable
fun Glyph(name: String, description: String?, tint: Color = Color.White, size: Int = 24) {
  Asset(name, Modifier.size(size.dp), description, ColorFilter.tint(tint))
}

@Composable
internal fun Asset(name: String, modifier: Modifier, description: String? = null, filter: ColorFilter? = null) {
  val context = LocalContext.current
  val request = remember(context, name) {
    ImageRequest.Builder(context).data("file:///android_asset/$name.svg")
      .decoderFactory(SvgDecoder.Factory()).build()
  }
  AsyncImage(request, description, modifier, colorFilter = filter)
}

fun media(path: String) = if (path.startsWith("/")) BuildConfig.SITE + path else path

@Composable
fun Primary(label: String, enabled: Boolean = true, click: () -> Unit) {
  Button(click, Modifier.fillMaxWidth().height(48.dp), enabled = enabled) {
    Text(label, fontFamily = manrope, color = if (enabled) Ink else Gray)
  }
}

@Composable
fun Hint(message: String?, retry: (() -> Unit)? = null) {
  if (message != null) {
    Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
      Text(message, color = Gray)
      retry?.let { TextButton(it) { Text("Повторить") } }
    }
  }
}

@Composable
fun Mark(modifier: Modifier = Modifier) = Box(modifier.size(32.dp, 3.dp).background(Gold, CircleShape))
