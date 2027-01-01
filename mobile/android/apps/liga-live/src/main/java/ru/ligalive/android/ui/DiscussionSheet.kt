package ru.ligalive.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.launch
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Discussion

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DiscussionSheet(room: Discussion, close: () -> Unit, vm: DiscussionViewModel = hiltViewModel()) {
  val state = remember(room, vm) { vm.open(room) }
  val owner = LocalLifecycleOwner.current
  var retry by remember(room) { mutableIntStateOf(0) }
  LaunchedEffect(state, owner, retry) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { state.observe() }
  }
  ModalBottomSheet(onDismissRequest = close, containerColor = Panel,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
    key(room) { DiscussionContent(room, state, close) { retry++ } }
  }
}

@Composable
internal fun DiscussionContent(room: Discussion, state: DiscussionState, close: () -> Unit, retry: () -> Unit) {
  val chat = room is Discussion.Chat
  val scope = rememberCoroutineScope()
  val list = rememberLazyListState()
  val format = remember { DateTimeFormatter.ofPattern(if (chat) "HH:mm" else "dd.MM HH:mm").withZone(ZoneId.systemDefault()) }
  var deleting by remember { mutableStateOf<String?>(null) }
  deleting?.let { id ->
    AlertDialog(onDismissRequest = { deleting = null }, title = { Text(stringResource(R.string.confirm_delete)) },
      confirmButton = {
        TextButton({ deleting = null; scope.launch { state.submit(id) } }) { Text(stringResource(R.string.remove_comment), color = Red) }
      }, dismissButton = { TextButton({ deleting = null }) { Text(stringResource(R.string.keep_comment)) } })
  }
  Column(Modifier.fillMaxWidth().fillMaxHeight(.82f).imePadding().padding(horizontal = Dimens.gutter),
    verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text(stringResource(if (chat) R.string.tournament_chat else R.string.comments),
        Modifier.weight(1f), fontWeight = Extra, fontSize = LigaType.boutTitle)
      TextButton(close) { Text(stringResource(R.string.close_discussion), color = Blue) }
    }
    if (state.rows.isEmpty()) {
      Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
        if (state.ready && state.enabled) Text(stringResource(R.string.discussion_empty), color = Gray)
        else if (state.error == null && state.enabled) CircularProgressIndicator(color = Blue)
      }
    } else {
      LazyColumn(Modifier.weight(1f), state = list, reverseLayout = chat,
        verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
        items(state.rows, key = { it.id }) { row ->
          Column(Modifier.fillMaxWidth().background(Field, LigaShapes.field).padding(Dimens.medium)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              Text(row.author, Modifier.weight(1f), fontWeight = Bold, color = Blue)
              Text(format.format(Instant.ofEpochMilli(row.time)), color = Gray, fontSize = LigaType.caption)
            }
            Text(row.text)
            if (row.mine) TextButton({ deleting = row.id }, enabled = !state.busy && state.ready) {
              Text(stringResource(R.string.remove_comment), color = Red)
            }
          }
        }
        if (state.more) item {
          TextButton({ scope.launch { state.loadMore() } }, enabled = !state.busy) { Text(stringResource(R.string.catalog_more)) }
        }
      }
    }
    if (!state.enabled) Text(stringResource(R.string.discussion_disabled), color = Gray)
    else {
      state.error?.let { error ->
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(stringResource(error), Modifier.weight(1f), color = Red)
          if (!state.ready) TextButton(retry) { Text(stringResource(R.string.retry)) }
        }
      }
      if (chat && state.profileFailed) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(stringResource(R.string.chat_profile_failed), Modifier.weight(1f), color = Gray)
          TextButton(retry) { Text(stringResource(R.string.retry)) }
        }
      }
      state.author?.let { name ->
        Text(stringResource(R.string.chat_author, name), color = Gray, fontSize = LigaType.bodySmall,
          maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
      }
      Row(Modifier.padding(bottom = Dimens.small), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
        OutlinedTextField(state.draft, { if (it.length <= 500) state.draft = it }, Modifier.weight(1f),
          placeholder = { Text(stringResource(R.string.discussion_message)) },
          enabled = !state.busy, maxLines = 3, shape = LigaShapes.field)
        Button({
          scope.launch {
            state.submit()
            if (state.draft.isEmpty()) list.scrollToItem(0)
          }
        }, enabled = state.canSend, colors = ButtonDefaults.buttonColors(containerColor = Blue)) {
          Text(stringResource(R.string.send_message))
        }
      }
    }
  }
}
