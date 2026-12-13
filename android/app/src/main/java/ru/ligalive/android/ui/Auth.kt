package ru.ligalive.android.ui

import android.util.Patterns
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.*
import ru.ligalive.android.BuildConfig

@Composable
private fun Agreement(checked: Boolean, change: (Boolean) -> Unit) {
  val browser = LocalUriHandler.current
  Row(verticalAlignment = Alignment.CenterVertically) {
    Checkbox(checked, change)
    Column {
      Text("Принимаю условия документов", fontSize = 13.sp)
      for ((path, title) in listOf("privacy" to "Политика конфиденциальности", "terms" to "Пользовательское соглашение")) {
        Text(title, Modifier.clickable { browser.openUri(BuildConfig.SITE + "/legal/" + path) }.padding(vertical = 5.dp),
          color = Gold, fontSize = 13.sp)
      }
    }
  }
}

@Composable
private fun Input(
  label: String, value: String, type: KeyboardType, modifier: Modifier = Modifier, change: (String) -> Unit
) {
  val placeholder = when (type) {
    KeyboardType.Password -> "Пароль"
    KeyboardType.Text -> "Ваше имя"
    else -> "example@mail.ru"
  }
  Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(label, fontSize = 13.sp, color = Gray)
    TextField(value, change, Modifier.fillMaxWidth().heightIn(min = 52.dp), singleLine = true,
      placeholder = { Text(placeholder) },
      visualTransformation = if (type == KeyboardType.Password) PasswordVisualTransformation() else VisualTransformation.None,
      keyboardOptions = KeyboardOptions(keyboardType = type),
      shape = RoundedCornerShape(12.dp), colors = TextFieldDefaults.colors(
        focusedContainerColor = Field, unfocusedContainerColor = Field,
        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent
      ))
  }
}

@Composable
internal fun Auth(
  s: AuthUiState, onDismiss: () -> Unit, onAccept: () -> Unit, onLogout: () -> Unit,
  onEnter: (String, String, String?) -> Unit, modifier: Modifier = Modifier
) {
  var form by remember { mutableStateOf(AuthForm()) }
  val register = form.register
  fun switch() {
    form = form.switchTo(!register)
    onDismiss()
  }
  BackHandler(register) { if (!s.busy) switch() }
  LaunchedEffect(s.sent) { if (s.sent) form = form.switchTo(false) }
  Column(modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
    verticalArrangement = Arrangement.spacedBy(18.dp, Alignment.CenterVertically)) {
    Mark()
    val consent = s.consent
    Text(if (consent) "Документы" else if (register) "Регистрация" else "Вход", fontSize = 32.sp, fontWeight = Extra)
    if (consent) {
      Text("Для продолжения ознакомьтесь с новой редакцией документов.")
      Agreement(form.agreed) { form = form.copy(agreed = it) }
      Primary("Продолжить", form.agreed && !s.busy, onAccept)
      TextButton(onLogout) { Text("Выйти") }
    } else {
      AccountFields(s, form, { form = it }, ::switch, onEnter)
    }
    if (s.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    Hint(s.error)
  }
}

@Composable
private fun AccountFields(
  s: AuthUiState, form: AuthForm, onChange: (AuthForm) -> Unit, switch: () -> Unit,
  onEnter: (String, String, String?) -> Unit
) {
  val (register, email, password, name, agreed) = form
  val browser = LocalUriHandler.current
  if (s.sent) Text("Проверьте почту. После подтверждения адреса войдите в приложение.", color = Gold)
  if (register) Input("Имя", name, KeyboardType.Text) { onChange(form.copy(name = it.take(80))) }
  Input("Электронная почта", email, KeyboardType.Email) { onChange(form.copy(email = it.take(254))) }
  Input(if (register) "Пароль · от 8 до 72 символов" else "Пароль", password, KeyboardType.Password) { onChange(form.copy(password = it)) }
  if (register) Agreement(agreed) { onChange(form.copy(agreed = it)) }
  val valid = remember(form) { form.isValid(Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches()) }
  Primary(if (register) "Зарегистрироваться" else "Войти", valid && !s.busy) {
    onEnter(email, password, name.takeIf { register })
  }
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
    TextButton(switch, enabled = !s.busy) { Text(if (register) "Уже есть аккаунт" else "Регистрация") }
    if (!register) TextButton({ browser.openUri(BuildConfig.SITE + "/profile") }) { Text("Забыли пароль?") }
  }
}
