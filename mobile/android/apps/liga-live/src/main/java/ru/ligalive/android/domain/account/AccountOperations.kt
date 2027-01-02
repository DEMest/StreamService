package ru.ligalive.android.domain.account

import ru.ligalive.android.domain.model.EmailChallenge
import ru.ligalive.android.domain.repository.AccountRepository

class RestoreAccount(private val repository: AccountRepository) {
  suspend operator fun invoke() = repository.restore()
}

class Login(private val repository: AccountRepository) {
  suspend fun verify(challenge: EmailChallenge, code: String, trust: Boolean) = repository.verify(challenge, code, trust)
  suspend operator fun invoke(email: String, password: String) = repository.login(email.trim(), password)
}

class Register(private val repository: AccountRepository) {
  suspend operator fun invoke(email: String, password: String, name: String) =
    repository.register(email.trim(), password, name.trim())
}

class AcceptConsent(private val repository: AccountRepository) {
  suspend operator fun invoke(version: String) = repository.accept(version)
}

class Logout(private val repository: AccountRepository) {
  suspend operator fun invoke() = repository.logout()
}

class LoadProfile(private val repository: AccountRepository) {
  suspend operator fun invoke() = repository.profile()
}

fun validRegistration(name: String, password: String, agreed: Boolean) =
  agreed && name.isNotBlank() && password.length >= 8 && password.encodeToByteArray().size <= 72
