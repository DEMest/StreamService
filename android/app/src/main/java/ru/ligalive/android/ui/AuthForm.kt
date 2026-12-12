package ru.ligalive.android.ui

internal data class AuthForm(
  val register: Boolean = false,
  val email: String = "",
  val password: String = "",
  val name: String = "",
  val agreed: Boolean = false
) {
  fun switchTo(register: Boolean) = copy(register = register, password = "", agreed = false)

  fun isValid(validEmail: Boolean): Boolean {
    if (!validEmail || password.isEmpty()) return false
    if (!register) return true
    return agreed && name.isNotBlank() && password.length >= 8 && password.encodeToByteArray().size <= 72
  }
}
