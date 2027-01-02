package ru.ligalive.android.ui

import android.util.Patterns
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.*
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.R

@Composable
private fun Agreement(checked: Boolean, change: (Boolean) -> Unit) {
  val browser = LocalUriHandler.current
  Row(verticalAlignment = Alignment.CenterVertically) {
    Checkbox(checked, change)
    Column {
      Text(stringResource(R.string.agree), fontSize = LigaType.bodySmall)
      for ((path, title) in listOf("privacy" to stringResource(R.string.privacy), "terms" to stringResource(R.string.terms))) {
        Text(title, Modifier.clickable { browser.openUri(BuildConfig.SITE + "/legal/" + path) }.padding(vertical = Dimens.linkVertical),
          color = Blue, fontSize = LigaType.bodySmall)
      }
    }
  }
}

@Composable
internal fun Input(
  label: String, value: String, type: KeyboardType, modifier: Modifier = Modifier, change: (String) -> Unit
) {
  val placeholder = when (type) {
    KeyboardType.NumberPassword -> "••••••"
    KeyboardType.Password -> "••••••••"
    KeyboardType.Text -> stringResource(R.string.name_hint)
    else -> stringResource(R.string.email_hint)
  }
  Column(modifier, verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
    Text(label, fontSize = LigaType.bodySmall, color = Gray)
    TextField(value, change, Modifier.fillMaxWidth().heightIn(min = Dimens.inputHeight), singleLine = true,
      placeholder = { Text(placeholder) },
      visualTransformation = when (type) {
        KeyboardType.Password, KeyboardType.NumberPassword -> PasswordVisualTransformation()
        else -> VisualTransformation.None
      },
      keyboardOptions = KeyboardOptions(keyboardType = type,
        imeAction = if (type == KeyboardType.Text || type == KeyboardType.Email) ImeAction.Next else ImeAction.Done),
      shape = LigaShapes.field, colors = TextFieldDefaults.colors(
        focusedContainerColor = Field, unfocusedContainerColor = Field,
        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent
      ))
  }
}

@Composable
internal fun Auth(
  s: AuthUiState, onDismiss: () -> Unit, onAccept: () -> Unit, onLogout: () -> Unit,
  onEnter: (String, String, String?) -> Unit, onVerify: (String, Boolean) -> Unit = { _, _ -> },
  onContinue: () -> Unit = {}, modifier: Modifier = Modifier, vm: AuthViewModel? = null
) {
  SecureAccountWindow()
  var form by remember(s.step, s.challenge, s.stage) { mutableStateOf(AuthForm()) }
  val register = form.register
  fun switch() {
    form = form.switchTo(!register)
    onDismiss()
  }
  val recheck = s.step == AccessStep.Recheck
  val other = s.step != AccessStep.Login
  val editingAddress = s.step == AccessStep.Address && s.challenge != null
  BackHandler((s.challenge != null || other) && !recheck) { if (!s.busy) onContinue() }
  BackHandler(editingAddress) { vm?.editAddress() }
  BackHandler(register) { if (!s.busy) switch() }
  val compact = LocalConfiguration.current.screenHeightDp < 640
  Column(modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState())
    .padding(if (compact) Dimens.gutter else Dimens.screen),
    verticalArrangement = Arrangement.spacedBy(if (compact) Dimens.small else Dimens.formGap, Alignment.CenterVertically)) {
    Brand()
    if (!other && !compact && !register && !s.consent && s.challenge == null && s.recovery == null) WelcomeArt()
    val consent = s.consent
    Text(stringResource(if (consent) R.string.documents else if (register) R.string.registration else s.step.title()), fontSize = LigaType.authTitle, fontWeight = Extra, letterSpacing = LigaType.headingTracking)
    s.notice?.let { Text(stringResource(it), color = Blue) }
    if (s.recovery != null) {
      Text(stringResource(R.string.save_codes))
      androidx.compose.foundation.text.selection.SelectionContainer {
        Text(s.recovery.recoveryCodes.joinToString("\n"))
      }
      Primary(stringResource(R.string.continue_button), true, onContinue)
    } else if (s.challenge != null) {
      CodeEntry(s.challenge, s.busy, if (other) R.string.confirm_code else R.string.login,
        { vm?.resend() }, onVerify)
      if (editingAddress) TextButton({ vm?.editAddress() }, enabled = !s.busy) {
        Text(stringResource(R.string.edit_address))
      }
      if (!other) TextButton(onContinue, enabled = !s.busy) { Text(stringResource(R.string.restart_login)) }
    } else if (other) {
      key(s.step) { RecoveryFields(s, requireNotNull(vm)) }
    } else if (consent) {
      Text(stringResource(R.string.review_documents))
      Agreement(form.agreed) { form = form.copy(agreed = it) }
      Primary(stringResource(R.string.continue_button), form.agreed && !s.busy, onAccept)
    } else {
      AccountFields(s, form, { form = it }, ::switch, onEnter) { vm?.show(it) }
    }
    if (consent || recheck) {
      var confirming by remember { mutableStateOf(false) }
      if (confirming) LogoutDialog({ confirming = false }, onLogout)
      TextButton({ confirming = true }, enabled = !s.busy) { Text(stringResource(R.string.logout)) }
    } else if (other) {
      TextButton(onContinue, enabled = !s.busy) { Text(stringResource(R.string.back_login)) }
    }
    if (s.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    Hint(s.failure.message())
  }
}

@Composable
private fun AccountFields(
  s: AuthUiState, form: AuthForm, onChange: (AuthForm) -> Unit, switch: () -> Unit,
  onEnter: (String, String, String?) -> Unit, show: (AccessStep) -> Unit
) {
  val (register, email, password, name, agreed) = form
  if (register) Input(stringResource(R.string.name), name, KeyboardType.Text) { onChange(form.copy(name = it.take(80))) }
  Input(stringResource(R.string.email), email, KeyboardType.Email) { onChange(form.copy(email = it.take(254))) }
  Input(stringResource(if (register) R.string.password_requirements else R.string.password), password, KeyboardType.Password) { onChange(form.copy(password = it)) }
  if (register) Agreement(agreed) { onChange(form.copy(agreed = it)) }
  val valid = remember(form) { form.isValid(Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches()) }
  Primary(stringResource(if (register) R.string.register else R.string.login), valid && !s.busy) {
    onEnter(email, password, name.takeIf { register })
  }
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
    TextButton(switch, enabled = !s.busy) { Text(stringResource(if (register) R.string.existing_account else R.string.registration)) }
    if (!register) TextButton({ show(AccessStep.Forgot) }) { Text(stringResource(R.string.forgot_password)) }
  }
  if (!register) TextButton({ show(AccessStep.VerifyEmail) }, enabled = !s.busy) {
    Text(stringResource(R.string.have_verification))
  }
}

@Composable
internal fun SecureAccountWindow() {
  // Защищаем в том числе резервные коды. После входа возвращаем прежний режим окна.
  val window = LocalActivity.current?.window
  DisposableEffect(window) {
    val added = window != null && window.attributes.flags and FLAG_SECURE == 0
    if (added) window?.addFlags(FLAG_SECURE)
    onDispose { if (added) window?.clearFlags(FLAG_SECURE) }
  }
}
