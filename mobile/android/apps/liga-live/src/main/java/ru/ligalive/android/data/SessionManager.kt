package ru.ligalive.android.data

import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException
import ru.ligalive.android.data.dto.SessionDto
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SessionManager @Inject constructor(
  private val api: Api, private val vault: Vault, private val access: Access
) {
  private val lock = Mutex()

  internal suspend fun save(session: SessionDto) {
    session.refreshToken?.let { vault.save(it) }
    access.token = requireNotNull(session.accessToken)
  }

  private suspend fun rotate() {
    val token = vault.read() ?: return
    try {
      save(api.refresh(mapOf("refreshToken" to token)))
    } catch (e: HttpException) {
      if (e.code() == 401) {
        access.token = null
        vault.clear()
      }
      throw e
    }
  }

  internal suspend fun <T> authorized(call: suspend () -> T): T {
    val previous = access.token
    return try {
      call()
    } catch (e: HttpException) {
      if (e.code() != 401) throw e
      lock.withLock {
        if (previous == access.token) rotate()
        if (access.token == null) throw e
      }
      call()
    }
  }

  internal suspend fun restore(): Boolean = lock.withLock {
    if (access.token == null) rotate()
    access.token != null
  }

  internal suspend fun logout() = lock.withLock {
    val refresh = vault.read()
    vault.clear()
    access.token = null
    if (refresh != null) {
      try {
        withTimeoutOrNull(4000) { api.logout(mapOf("refreshToken" to refresh)) }
      } catch (_: IOException) {
        // Локальный выход доступен и без сети.
      } catch (_: HttpException) { }
    }
    Unit
  }
}
