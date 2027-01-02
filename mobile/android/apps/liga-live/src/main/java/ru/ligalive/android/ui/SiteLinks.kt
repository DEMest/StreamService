package ru.ligalive.android.ui

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.withResumed
import androidx.lifecycle.compose.LifecycleStartEffect
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.delay
import ru.ligalive.android.R
import ru.ligalive.android.SiteLink
import ru.ligalive.android.data.LinkedContent
import ru.ligalive.android.data.dto.StreamLinkDto
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.model.Video
import ru.ligalive.android.ui.detail.VideoErrorContent

@HiltViewModel
internal class LinkedViewModel @Inject constructor(val content: LinkedContent) : ViewModel()

@Composable
internal fun ShareButton(link: SiteLink) {
  if (ru.ligalive.android.siteLink(link.url) != link) return
  val context = LocalContext.current
  val title = stringResource(R.string.share_link)
  IconButton({
    val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link.url)
    context.startActivity(Intent.createChooser(share, title))
  }) {
    Icon(painterResource(R.drawable.ic_share_link), title)
  }
}

@Composable
internal fun LinkedFight(event: String, id: String, back: () -> Unit,
  vm: LinkedViewModel = hiltViewModel(), open: (Bout) -> Unit
) {
  var retry by remember { mutableIntStateOf(0) }
  var failure by remember { mutableStateOf<UiFailure?>(null) }
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(event, id, retry) {
    failure = null
    var result: Bout? = null
    runUiTask({ failure = it }) { result = vm.content.bout(event, id) }
    // Ответ может прийти до завершения перехода с предыдущего экрана.
    result?.let { bout -> owner.lifecycle.withResumed { open(bout) } }
  }
  Column(Modifier.fillMaxSize().padding(Dimens.screen)) {
    TextButton(back) { Text(stringResource(R.string.back)) }
    if (failure == null) LinearProgressIndicator(Modifier.fillMaxWidth())
    else Hint(if (failure == UiFailure.Offline) failure.message() else stringResource(R.string.bout_unavailable)) { retry++ }
  }
}

@Composable
internal fun WatchStream(link: SiteLink.Stream, hidden: Boolean, expand: (Boolean) -> Unit,
  back: () -> Unit, vm: LinkedViewModel = hiltViewModel()
) {
  var stream by remember(link) { mutableStateOf<StreamLinkDto?>(null) }
  var retry by remember { mutableIntStateOf(0) }
  var failed by remember { mutableStateOf(false) }
  var active by remember { mutableStateOf(false) }
  LifecycleStartEffect(link) {
    active = true
    onStopOrDispose { active = false }
  }
  LaunchedEffect(link, retry, active) {
    if (!active) return@LaunchedEffect
    failed = false
    while (true) {
      runUiTask({ failed = true; stream = null }) {
        stream = vm.content.stream(link)
        failed = false
      }
      delay(if (failed) 10000L else 30000L)
    }
  }
  BackHandler(hidden) { expand(false) }
  Column(Modifier.fillMaxSize()) {
    if (!hidden) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      IconButton(back) { Glyph("back", stringResource(R.string.back)) }
      Text(link.stream, Modifier.weight(1f), fontWeight = Bold)
      ShareButton(link)
    }
    val current = stream
    when {
      failed -> Hint(stringResource(R.string.stream_unavailable)) { retry++ }
      current == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
      else -> {
        var camera by remember(current.hlsUrl) { mutableIntStateOf(1) }
        val composite = current.feedMode == "composite"
        val video = Video(current.hlsUrl, camera.takeIf { composite })
        val player = rememberPlayback(video, true)
        Box(Modifier.fillMaxWidth().weight(1f).background(RaisedPanel), contentAlignment = Alignment.Center) {
          val problem = player.failure
          if (problem != null) VideoErrorContent(problem, player::retry)
          else PlayerBox(video, player, hidden, { expand(!hidden) })
        }
        if (composite && !hidden) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
          for (n in 1..4) TextButton({ camera = n }, enabled = n != camera) {
            Text(stringResource(R.string.mat_title, n.toString()))
          }
        }
      }
    }
  }
}
