package ru.ligalive.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.inject.Inject
import kotlinx.coroutines.launch
import ru.ligalive.android.R
import ru.ligalive.android.data.AccessRepository
import ru.ligalive.android.data.dto.LoginDevice
import ru.ligalive.android.domain.model.EmailChallenge

@HiltViewModel
class DevicesViewModel @Inject constructor(private val access: AccessRepository) : ViewModel() {
  var rows by mutableStateOf(emptyList<LoginDevice>())
    private set
  var pending by mutableStateOf<EmailChallenge?>(null)
    private set
  var busy by mutableStateOf(false)
    private set
  var error by mutableStateOf<UiFailure?>(null)
    private set
  var done by mutableStateOf(false)
    private set

  init { refresh() }

  private fun run(block: suspend () -> Unit) {
    if (busy) return
    busy = true
    done = false
    error = null
    viewModelScope.launch {
      try {
        runUiTask({ error = if (pending != null && it == UiFailure.InvalidInput) UiFailure.InvalidCode else it }, block)
      } finally {
        busy = false
      }
    }
  }

  fun refresh() = run { rows = access.devices() }

  fun change(device: LoginDevice?) = run {
    if (device?.current == true) access.forget() else access.revoke(device?.id)
    rows = access.devices()
    done = true
  }

  fun renew() = run { pending = access.renew(pending?.id) }

  fun cancel() {
    pending = null
    error = null
  }

  fun confirm(code: String) = run {
    access.confirmDevice(requireNotNull(pending).id, code)
    pending = null
    rows = access.devices()
    done = true
  }
}

private fun dateLabel(value: String) = runCatching {
  Instant.parse(value).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm"))
}.getOrDefault(value)

@Composable
internal fun DevicesScreen(back: () -> Unit, expire: () -> Unit, vm: DevicesViewModel = hiltViewModel()) {
  SecureAccountWindow()
  var selected by remember { mutableStateOf<LoginDevice?>(null) }
  var confirming by remember { mutableStateOf(false) }
  LaunchedEffect(vm.error) { if (vm.error == UiFailure.SessionExpired) expire() }
  if (confirming) {
    val device = selected
    AlertDialog(onDismissRequest = { confirming = false },
      text = {
        Text(when {
          device == null -> stringResource(R.string.device_others_hint)
          device.current -> stringResource(R.string.device_forget_hint)
          else -> stringResource(R.string.device_remove_hint, device.clientLabel)
        })
      },
      confirmButton = {
        TextButton({ confirming = false; vm.change(device) }) { Text(stringResource(R.string.confirm_code), color = Red) }
      },
      dismissButton = { TextButton({ confirming = false }) { Text(stringResource(R.string.profile_cancel)) } })
  }
  val challenge = vm.pending
  Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(Dimens.screen),
    verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
    TextButton(back, enabled = !vm.busy) { Text(stringResource(R.string.back)) }
    Text(stringResource(R.string.devices), fontSize = LigaType.heading, fontWeight = Bold)
    if (vm.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    if (vm.done) Text(stringResource(R.string.device_done), color = Blue)
    Hint(vm.error.message(), if (challenge == null && !vm.busy) vm::refresh else null)
    if (challenge != null) {
      BackHandler { if (!vm.busy) vm.cancel() }
      CodeEntry(challenge, vm.busy, R.string.confirm_code, vm::renew) { code, _ -> vm.confirm(code) }
      TextButton(vm::cancel, enabled = !vm.busy) { Text(stringResource(R.string.profile_cancel)) }
    } else {
      for (device in vm.rows) {
        Column(Modifier.fillMaxWidth().background(Field, LigaShapes.field).padding(Dimens.medium),
          verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
          Text(device.clientLabel, fontWeight = Bold)
          Text(stringResource(when {
            device.current -> R.string.device_current
            device.active -> R.string.device_active
            else -> R.string.device_trust
          }), color = Blue)
          if (!device.detailsPending) Text(stringResource(R.string.device_seen, dateLabel(device.lastSeenAt)))
          device.trustedUntil?.let { Text(stringResource(R.string.device_until, dateLabel(it))) }
          if (device.current && device.trustedUntil != null) {
            TextButton(vm::renew, enabled = !vm.busy) { Text(stringResource(R.string.device_renew)) }
          }
          if (!device.current || device.trustedUntil != null) {
            TextButton({ selected = device; confirming = true }, enabled = !vm.busy) {
              Text(stringResource(if (device.current) R.string.device_forget else R.string.device_remove), color = Red)
            }
          }
        }
      }
      if (vm.rows.any { !it.current }) {
        TextButton({ selected = null; confirming = true }, enabled = !vm.busy) {
          Text(stringResource(R.string.device_others), color = Red)
        }
      }
    }
  }
}
