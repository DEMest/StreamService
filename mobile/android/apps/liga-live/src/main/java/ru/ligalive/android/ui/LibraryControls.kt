package ru.ligalive.android.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.LifecycleResumeEffect
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*

internal fun Tournament.saved() = SavedTournament(id, title, live > 0)

@Composable
internal fun Bookmark(saved: Boolean, busy: Boolean, click: () -> Unit) {
  IconButton(click, enabled = !busy) {
    Glyph(if (saved) "bookmarked" else "bookmark",
      stringResource(if (saved) R.string.unbookmark else R.string.bookmark), if (saved) Blue else Ink)
  }
}

@Composable
internal fun AlertToggle(library: Library, busy: Boolean, vm: LibraryViewModel) {
  val enabled = library.alerts
  val context = LocalContext.current
  var allowed by remember { mutableStateOf(vm.allowed()) }
  var denied by remember { mutableStateOf(false) }
  LifecycleResumeEffect(vm) {
    allowed = vm.allowed()
    onPauseOrDispose {}
  }
  val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    allowed = granted && vm.allowed()
    denied = !allowed
    if (allowed) vm.notifications(true)
  }
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f).padding(end = Dimens.small)) {
      Text(stringResource(R.string.live_alerts), fontWeight = Bold)
      Text(stringResource(R.string.alerts_info), fontSize = LigaType.label, color = Gray)
    }
    Switch(enabled && allowed, { on ->
      when {
        !on || allowed -> vm.notifications(on)
        Build.VERSION.SDK_INT >= 33 -> permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        else -> denied = true
      }
    }, enabled = !busy)
  }
  if (enabled && allowed) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f).padding(end = Dimens.small)) {
        Text(stringResource(R.string.instant_alerts), fontWeight = Bold)
        Text(stringResource(R.string.instant_info), fontSize = LigaType.label, color = Gray)
      }
      Switch(library.instant, vm::instant, enabled = !busy)
    }
  }
  if (!allowed && (denied || enabled)) {
    TextButton({
      context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
    }) { Text(stringResource(R.string.alerts_settings), color = Blue) }
  }
}

@Composable
internal fun TournamentActions(event: Tournament, library: Library, busy: Boolean, vm: LibraryViewModel) {
  val subscribed = library.subscriptions.any { it.id == event.id }
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
    ShareButton(ru.ligalive.android.SiteLink.Event(event.id))
    val saved = library.favorites.any { it.id == event.id }
    OutlinedButton({ vm.favorite(event.saved()) }, Modifier.weight(1f), enabled = !busy,
      contentPadding = PaddingValues(Dimens.tiny)) {
      Text(stringResource(if (saved) R.string.unbookmark else R.string.bookmark), fontSize = LigaType.bodySmall)
    }
    if (event.local) Button({ vm.subscribe(event.saved(), !subscribed) }, Modifier.weight(1f), enabled = !busy,
      contentPadding = PaddingValues(Dimens.tiny)) {
      Text(stringResource(if (subscribed) R.string.unsubscribe else R.string.subscribe), fontSize = LigaType.bodySmall)
    }
  }
  if (subscribed) AlertToggle(library, busy, vm)
}

internal fun LazyListScope.libraryItems(
  favorites: Boolean, library: Library, busy: Boolean, vm: LibraryViewModel, open: (String) -> Unit
) {
  val rows = if (favorites) library.favorites else library.subscriptions
  if (!favorites) item { AlertToggle(library, busy, vm) }
  if (rows.isEmpty()) item {
    Hint(stringResource(if (favorites) R.string.favorites_empty else R.string.subscriptions_empty))
  }
  items(rows, key = { it.id }) { row ->
    Row(Modifier.fillMaxWidth().background(Field, LigaShapes.card).clickable { open(row.id) }
      .padding(Dimens.medium), verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f)) {
        if (!favorites && row.live) Text(stringResource(R.string.live_badge), color = Red, fontWeight = Bold)
        Text(row.title, fontWeight = Bold, fontSize = LigaType.bodyLarge)
      }
      if (favorites) Bookmark(true, busy) { vm.favorite(row) }
      else TextButton({ vm.subscribe(row, false) }, enabled = !busy) {
        Text(stringResource(R.string.unsubscribe), color = Blue)
      }
    }
  }
}
