package ru.ligalive.android.ui

import android.util.Patterns
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.launch
import ru.ligalive.android.R
import ru.ligalive.android.data.AccessRepository
import ru.ligalive.android.data.ProfileAccess
import ru.ligalive.android.domain.model.EmailChallenge

internal enum class SecurityAction(val title: Int, val hint: Int, val purpose: String) {
  Email(R.string.security_email, R.string.security_email_hint, "change"),
  Password(R.string.security_password, R.string.security_password_hint, ""),
  Codes(R.string.security_backup, R.string.security_backup_hint, "backup")
}

@HiltViewModel
internal class SecurityViewModel @Inject constructor(private val access: AccessRepository) : ViewModel() {
  var available by mutableStateOf<ProfileAccess?>(null)
    private set
  var action by mutableStateOf<SecurityAction?>(null)
    private set
  var pending by mutableStateOf<EmailChallenge?>(null)
    private set
  var codes by mutableStateOf(emptyList<String>())
    private set
  var busy by mutableStateOf(false)
    private set
  var error by mutableStateOf<UiFailure?>(null)
    private set
  var enterLink by mutableStateOf(false)
    private set
  var completed by mutableStateOf<Int?>(null)
    private set
  private var grant by mutableStateOf<String?>(null)
  val newAddress get() = grant != null

  init { refresh() }

  fun refresh() = submit { available = access.profileAccess() }

  fun select(next: SecurityAction?) {
    if (busy || completed != null) return
    action = next
    pending = null
    grant = null
    codes = emptyList()
    error = null
    enterLink = false
  }

  private fun submit(block: suspend () -> Unit) {
    if (busy || completed != null) return
    busy = true
    error = null
    viewModelScope.launch {
      try {
        runUiTask({ failure ->
          error = when {
            failure == UiFailure.Conflict && newAddress -> UiFailure.EmailTaken
            failure == UiFailure.InvalidInput && pending != null -> UiFailure.InvalidCode
            failure == UiFailure.InvalidInput && enterLink -> UiFailure.InvalidLink
            failure == UiFailure.InvalidInput && !newAddress -> UiFailure.InvalidLogin
            else -> failure
          }
        }, block)
      } finally {
        busy = false
      }
    }
  }

  fun useLink() {
    if (!busy) {
      error = null
      enterLink = true
    }
  }

  fun requestLink(email: String) = submit {
    access.forgot(email)
    enterLink = true
  }

  fun reset(token: String, password: String) = submit {
    access.reset(token, password)
    completed = R.string.password_changed
  }

  fun begin(password: String) = submit {
    pending = access.beginChange(password, requireNotNull(action).purpose)
  }

  fun address(email: String) = submit {
    pending = access.address(requireNotNull(grant), email)
  }

  fun editAddress() {
    if (!busy && newAddress) {
      pending = null
      error = null
    }
  }

  fun resend() = submit {
    val id = requireNotNull(pending).id
    pending = grant?.let { access.resendAddress(it, id) }
      ?: access.resendChange(id, requireNotNull(action).purpose)
  }

  fun verify(code: String) = submit {
    val id = requireNotNull(pending).id
    val permit = grant
    when {
      permit != null -> {
        access.confirmAddress(permit, id, code)
        completed = R.string.address_changed
      }
      action == SecurityAction.Email -> grant = access.changeEmail(id, code)
      else -> codes = access.rotateCodes(id, code)
    }
    pending = null
  }
}

@Composable
internal fun SecurityScreen(
  email: String, back: () -> Unit, expire: () -> Unit, changed: (Int) -> Unit,
  vm: SecurityViewModel = hiltViewModel()
) {
  SecureAccountWindow()
  val action = vm.action
  val challenge = vm.pending
  val locked = vm.busy || vm.completed != null
  val showingCodes = vm.codes.isNotEmpty()
  fun goBack() {
    when {
      locked || showingCodes -> return
      action == null -> back()
      vm.newAddress && challenge != null -> vm.editAddress()
      else -> vm.select(null)
    }
  }
  BackHandler { goBack() }
  LaunchedEffect(vm.error, vm.completed) {
    if (vm.error == UiFailure.SessionExpired) expire()
    vm.completed?.let(changed)
  }
  key(action, challenge, vm.newAddress, showingCodes, vm.enterLink) {
    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(Dimens.screen),
      verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
      if (!showingCodes) TextButton(::goBack, enabled = !locked) { Text(stringResource(R.string.back)) }
      Text(stringResource(action?.title ?: R.string.security), fontSize = LigaType.heading, fontWeight = Bold)
      if (locked) LinearProgressIndicator(Modifier.fillMaxWidth())
      Hint(vm.error.message(), if (vm.available == null && !locked) vm::refresh else null)
      when {
        vm.completed != null -> Unit
        showingCodes -> {
          Text(stringResource(R.string.save_codes))
          SelectionContainer { Text(vm.codes.joinToString("\n")) }
          Primary(stringResource(R.string.saved_codes), true) { vm.select(null) }
        }
        action == null -> {
          Text(email, color = Gray)
          val available = vm.available
          if (available == ProfileAccess.Technical) Text(stringResource(R.string.security_personal))
          if (available == ProfileAccess.PasswordOnly) Text(stringResource(R.string.security_requires_code))
          if (available == ProfileAccess.Protected || available == ProfileAccess.PasswordOnly) {
            for (option in SecurityAction.entries) {
              if (available == ProfileAccess.PasswordOnly && option != SecurityAction.Password) continue
              OutlinedButton({ vm.select(option) }, Modifier.fillMaxWidth()) { Text(stringResource(option.title)) }
            }
          }
        }
        challenge != null -> {
          val label = when {
            vm.newAddress -> R.string.confirm_email_change
            action == SecurityAction.Codes -> R.string.replace_codes
            else -> R.string.continue_button
          }
          CodeEntry(challenge, locked, label, vm::resend) { code, _ -> vm.verify(code) }
          if (vm.newAddress) TextButton(vm::editAddress, enabled = !locked) {
            Text(stringResource(R.string.edit_address))
          }
        }
        vm.newAddress -> {
          var address by remember { mutableStateOf("") }
          Text(stringResource(R.string.security_new_email))
          Input(stringResource(R.string.new_email), address, KeyboardType.Email) { address = it.take(254) }
          Primary(stringResource(R.string.send_code), !locked && !address.trim().equals(email, true) &&
            Patterns.EMAIL_ADDRESS.matcher(address.trim()).matches()) { vm.address(address.trim()) }
        }
        action == SecurityAction.Password -> {
          Text(email, color = Gray)
          Text(stringResource(action.hint))
          if (vm.enterLink) {
            Text(stringResource(R.string.security_sent), color = Blue)
            MailPasswordFields(true, locked, vm::reset)
            TextButton({ vm.requestLink(email) }, enabled = !locked) { Text(stringResource(R.string.request_link)) }
          } else {
            Primary(stringResource(R.string.send_link), !locked) { vm.requestLink(email) }
            TextButton(vm::useLink, enabled = !locked) { Text(stringResource(R.string.have_link)) }
          }
        }
        else -> {
          var password by remember { mutableStateOf("") }
          Text(email, color = Gray)
          Text(stringResource(action.hint))
          Input(stringResource(R.string.current_password), password, KeyboardType.Password) { password = it }
          Primary(stringResource(R.string.send_code), !locked && password.length in 1..128) { vm.begin(password) }
        }
      }
    }
  }
}
