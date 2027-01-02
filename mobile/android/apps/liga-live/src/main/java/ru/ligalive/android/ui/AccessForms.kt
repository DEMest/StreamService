package ru.ligalive.android.ui

import android.util.Patterns
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import java.time.Instant
import kotlinx.coroutines.delay
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.EmailChallenge

internal fun mailToken(link: String, reset: Boolean, site: String = BuildConfig.SITE): String? {
  val prefix = site.trimEnd('/') + "/profile#" + if (reset) "resetPassword=" else "verifyEmail="
  val value = link.trim()
  if (!value.startsWith(prefix)) return null
  return value.removePrefix(prefix).takeIf { it.matches(Regex("[A-Za-z0-9_-]{43}")) }
}

@Composable
internal fun CodeEntry(
  challenge: EmailChallenge, busy: Boolean, label: Int, resend: () -> Unit,
  verify: (String, Boolean) -> Unit
) {
  var code by remember(challenge) { mutableStateOf("") }
  var trust by remember(challenge) { mutableStateOf(false) }
  val until = remember(challenge) {
    runCatching { Instant.parse(challenge.resendAt).toEpochMilli() }.getOrDefault(0L)
  }
  val seconds by produceState(0L, challenge) {
    do {
      value = ((until - System.currentTimeMillis() + 999) / 1000).coerceIn(0, 60)
      if (value > 0) delay(1000)
    } while (value > 0)
  }
  Input(stringResource(R.string.email_code, challenge.maskedEmail), code, KeyboardType.NumberPassword) {
    code = it.filter { digit -> digit in '0'..'9' }.take(6)
  }
  if (challenge.canTrust) Row(verticalAlignment = Alignment.CenterVertically) {
    Checkbox(trust, { trust = it }, enabled = !busy)
    Text(stringResource(R.string.trust_phone), fontSize = LigaType.bodySmall)
  }
  Primary(stringResource(label), code.length == 6 && !busy) { verify(code, trust) }
  TextButton(resend, enabled = !busy && seconds == 0L) {
    Text(if (seconds == 0L) stringResource(R.string.send_again) else stringResource(R.string.send_after, seconds))
  }
}

internal fun AccessStep.title() = when (this) {
  AccessStep.Login -> R.string.login_title
  AccessStep.VerifyEmail -> R.string.verify_mail
  AccessStep.Forgot -> R.string.restore_password
  AccessStep.Reset -> R.string.new_password
  AccessStep.Backup -> R.string.backup_access
  AccessStep.Address -> R.string.new_email
  AccessStep.Recheck -> R.string.confirm_session
}

@Composable
internal fun RecoveryFields(s: AuthUiState, vm: AuthViewModel) {
  var email by remember { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  var secret by remember { mutableStateOf("") }
  val validEmail = Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches()
  when (s.step) {
    AccessStep.Recheck -> {
      Text(stringResource(R.string.require_confirmation))
      Primary(stringResource(R.string.send_code), !s.busy, vm::recheck)
    }
    AccessStep.Forgot, AccessStep.Backup, AccessStep.Address -> {
      val backup = s.step == AccessStep.Backup
      if (backup) Text(stringResource(R.string.backup_hint))
      if (s.step == AccessStep.Address) Text(stringResource(R.string.address_hint))
      Input(stringResource(R.string.email), email, KeyboardType.Email) { email = it.take(254) }
      if (backup) {
        Input(stringResource(R.string.password), password, KeyboardType.Password) { password = it }
        Input(stringResource(R.string.backup_code), secret, KeyboardType.Password) { secret = it.take(64) }
      }
      Primary(stringResource(if (s.step == AccessStep.Forgot) R.string.send_link else R.string.continue_button),
        !s.busy && validEmail && (!backup || (password.isNotEmpty() && secret.isNotBlank()))) {
        when (s.step) {
          AccessStep.Backup -> vm.recover(email, password, secret)
          AccessStep.Address -> vm.address(email)
          else -> vm.forgot(email)
        }
      }
      if (s.step == AccessStep.Forgot) {
        TextButton({ vm.show(AccessStep.Reset) }, enabled = !s.busy) { Text(stringResource(R.string.have_link)) }
        TextButton({ vm.show(AccessStep.Backup) }, enabled = !s.busy) { Text(stringResource(R.string.backup_access)) }
      }
    }
    AccessStep.VerifyEmail, AccessStep.Reset -> {
      val reset = s.step == AccessStep.Reset
      MailPasswordFields(reset, s.busy, vm::finishLink)
      if (reset) TextButton({ vm.show(AccessStep.Forgot) }, enabled = !s.busy) {
        Text(stringResource(R.string.request_link))
      }
    }
    AccessStep.Login -> Unit
  }
}

@Composable
internal fun MailPasswordFields(reset: Boolean, busy: Boolean, finish: (String, String) -> Unit) {
  var secret by remember { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  var repeat by remember { mutableStateOf("") }
  Text(stringResource(if (reset) R.string.reset_hint else R.string.verify_hint))
  Input(stringResource(R.string.mail_link), secret, KeyboardType.Password) { secret = it.take(1024) }
  val token = mailToken(secret, reset)
  if (secret.isNotBlank() && token == null) Hint(stringResource(R.string.wrong_link))
  Input(stringResource(if (reset) R.string.password_requirements else R.string.password), password,
    KeyboardType.Password) { password = it }
  if (reset) {
    Input(stringResource(R.string.repeat_password), repeat, KeyboardType.Password) { repeat = it }
    if (repeat.isNotEmpty() && repeat != password) Hint(stringResource(R.string.password_mismatch))
  }
  Primary(stringResource(if (reset) R.string.save_password else R.string.verify_mail),
    !busy && token != null && password.length >= 8 && password.encodeToByteArray().size <= 72 &&
      (!reset || password == repeat)) { finish(requireNotNull(token), password) }
}
