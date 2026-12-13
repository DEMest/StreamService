package ru.ligalive.android.domain.repository

import ru.ligalive.android.domain.model.Account
import ru.ligalive.android.domain.model.Profile

interface AccountRepository {
  suspend fun restore(): Account?
  suspend fun login(email: String, password: String): Account
  suspend fun register(email: String, password: String, name: String)
  suspend fun accept(version: String): Account
  suspend fun logout()
  suspend fun profile(): Profile
}
