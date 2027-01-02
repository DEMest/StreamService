package ru.ligalive.android.domain.repository

import ru.ligalive.android.domain.model.EmailChallenge
import ru.ligalive.android.domain.model.LoginResult
import ru.ligalive.android.domain.model.Account
import ru.ligalive.android.domain.model.Profile

interface AccountRepository {
  suspend fun restore(): Account?
  suspend fun login(email: String, password: String): LoginResult
  suspend fun verify(challenge: EmailChallenge, code: String, trust: Boolean): Account
  suspend fun register(email: String, password: String, name: String)
  suspend fun accept(version: String): Account
  suspend fun logout()
  suspend fun profile(): Profile
  suspend fun rename(name: String): Profile
  suspend fun avatar(): ByteArray
  suspend fun setAvatar(jpeg: ByteArray?)
}
