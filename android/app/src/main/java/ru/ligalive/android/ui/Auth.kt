package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.*
import coil.compose.AsyncImage
import ru.ligalive.android.*
import ru.ligalive.android.domain.*

import androidx.compose.ui.platform.LocalUriHandler
import androidx.activity.compose.BackHandler
import android.util.Patterns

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
private fun Input(label: String, value: String, password: Boolean = false, change: (String) -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(label, fontSize = 13.sp, color = Gray)
    TextField(value, change, Modifier.fillMaxWidth().heightIn(min = 52.dp), singleLine = true,
      placeholder = { Text(if (password) "Пароль" else if (label == "Имя") "Ваше имя" else "example@mail.ru") },
      visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
      keyboardOptions = KeyboardOptions(keyboardType = when {
        password -> KeyboardType.Password
        label == "Имя" -> KeyboardType.Text
        else -> KeyboardType.Email
      }),
      shape = RoundedCornerShape(12.dp), colors = TextFieldDefaults.colors(
        focusedContainerColor = Field, unfocusedContainerColor = Field,
        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent
      ))
  }
}

@Composable
fun Auth(s: State, vm: LigaViewModel) {
  var register by remember { mutableStateOf(false) }
  var email by remember { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  var name by remember { mutableStateOf("") }
  var agreed by remember { mutableStateOf(false) }
  val browser = LocalUriHandler.current
  fun switch() {
    register = !register
    password = ""
    agreed = false
    vm.dismiss()
  }
  BackHandler(register) { if (!s.busy) switch() }
  LaunchedEffect(s.sent) { if (s.sent) { register = false; password = ""; agreed = false } }
  Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
    verticalArrangement = Arrangement.spacedBy(18.dp, Alignment.CenterVertically)) {
    Mark()
    val consent = s.stage == Stage.Consent
    Text(if (consent) "Документы" else if (register) "Регистрация" else "Вход", fontSize = 32.sp, fontWeight = Extra)
    if (consent) {
      Text("Для продолжения ознакомьтесь с новой редакцией документов.")
      Agreement(agreed) { agreed = it }
      Primary("Продолжить", agreed && !s.busy, vm::accept)
      TextButton(vm::logout) { Text("Выйти") }
    } else {
      if (s.sent) Text("Проверьте почту. После подтверждения адреса войдите в приложение.", color = Gold)
      if (register) Input("Имя", name) { name = it.take(80) }
      Input("Электронная почта", email) { email = it.take(254) }
      Input(if (register) "Пароль · от 8 до 72 символов" else "Пароль", password, true) { password = it }
      if (register) Agreement(agreed) { agreed = it }
      val valid = Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches() && password.isNotEmpty() &&
        (!register || (agreed && name.isNotBlank() && password.length >= 8 && password.encodeToByteArray().size <= 72))
      Primary(if (register) "Зарегистрироваться" else "Войти", valid && !s.busy) {
        vm.enter(email, password, name.takeIf { register })
      }
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(::switch, enabled = !s.busy) { Text(if (register) "Уже есть аккаунт" else "Регистрация") }
        if (!register) TextButton({ browser.openUri(BuildConfig.SITE + "/profile") }) { Text("Забыли пароль?") }
      }
    }
    if (s.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    Hint(s.error)
  }
}
