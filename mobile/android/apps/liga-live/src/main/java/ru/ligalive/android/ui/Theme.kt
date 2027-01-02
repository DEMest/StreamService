package ru.ligalive.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.font.*
import androidx.compose.ui.unit.Dp
import coil.compose.AsyncImage
import coil.decode.SvgDecoder
import coil.request.ImageRequest
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.R

// Цвета из apps/web/src/app/afisha.css. Видео остаётся на тёмной подложке.
val Ink = Color(0xFF101012)
val Panel = Color.White
val Field = Color(0xFFF2F3F4)
val Gray = Color(0xFF67686D)
val Red = Color(0xFFFF3B1A)
val Blue = Color(0xFF2045EB)
internal val RaisedPanel = Color(0xFF141519)
internal val Outline = Color(0xFFDEDFE2)
internal val RedRing = Red
internal val BlueRing = Blue
internal val RedCorner = Red
internal val BlueCorner = Blue
val Extra = FontWeight.ExtraBold
val Bold = FontWeight.Bold

@OptIn(ExperimentalTextApi::class)
private val manrope = FontFamily(listOf(400, 500, 600, 700, 800).map {
  Font(R.font.manrope, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it)))
})

@Composable
fun LigaTheme(content: @Composable () -> Unit) {
  MaterialTheme(colorScheme = lightColorScheme(
    primary = Ink, onPrimary = Panel, background = Panel, onBackground = Ink,
    surface = Panel, onSurface = Ink, surfaceContainerLow = Field, surfaceContainerHigh = Field,
    onSurfaceVariant = Gray, outline = Outline, secondary = Blue, surfaceTint = Panel
  )) {
    CompositionLocalProvider(LocalContentColor provides Ink, LocalTextStyle provides androidx.compose.ui.text.TextStyle(
      fontFamily = manrope, fontWeight = FontWeight.Medium, fontSize = LigaType.body, letterSpacing = LigaType.tight
    ), content = content)
  }
}

@Composable
fun Glyph(name: String, description: String?, tint: Color = LocalContentColor.current, size: Dp = Dimens.icon) {
  Asset(name, Modifier.size(size), description, ColorFilter.tint(tint))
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
  Button(click, Modifier.fillMaxWidth().height(Dimens.buttonHeight), enabled = enabled) {
    Text(label, fontFamily = manrope, fontWeight = Bold, fontSize = LigaType.bodyLarge, color = if (enabled) Panel else Gray)
  }
}

@Composable
internal fun UiFailure?.message(): String? = this?.let { stringResource(it.messageId) }

@Composable
fun Hint(message: String?, retry: (() -> Unit)? = null) {
  if (message != null) {
    Column(Modifier.fillMaxWidth().padding(Dimens.medium), horizontalAlignment = Alignment.CenterHorizontally) {
      Text(message, color = Gray)
      retry?.let { TextButton(it) { Text(stringResource(R.string.retry)) } }
    }
  }
}

@Composable
internal fun Brand(modifier: Modifier = Modifier) {
  Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.liga_foreground), null,
      Modifier.size(Dimens.logoWidth, Dimens.seekHeight), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
    Asset("wordmark", Modifier.size(Dimens.wordmarkWidth, Dimens.large), stringResource(R.string.app_name))
  }
}
