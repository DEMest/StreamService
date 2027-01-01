package ru.ligalive.android.data

import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException
import ru.ligalive.android.data.dto.SessionDto
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

// Только смена контекста может вернуть один access JWT без ротации refresh.
internal fun SessionDto.validateTokens(contextChange: Boolean = false): String {
  val token = requireNotNull(accessToken?.takeIf { it.isNotBlank() })
  require((contextChange && refreshToken == null) || !refreshToken.isNullOrBlank())
  return token
}

@Singleton
class SessionManager @Inject constructor(
  private val api: Api, private val vault: Vault, private val access: Access
) {
  private val lock = Mutex()
  // Ротация JWT не меняет сессию. Новый вход и выход отменяют повторы старых запросов.
  @Volatile private var generation = 0L

  internal suspend fun save(session: SessionDto, contextChange: Boolean = false) = lock.withLock {
    persist(session, contextChange)
    if (!contextChange) generation++
  }

  private suspend fun persist(session: SessionDto, contextChange: Boolean = false) {
    val token = session.validateTokens(contextChange)
    session.refreshToken?.let { vault.save(it) }
    access.token = token
  }

  // Сервер меняет одноразовый refresh до ответа. Закрытие экрана не должно
  // отменять запрос или запись нового токена посередине ротации.
  private suspend fun rotate() = withContext(NonCancellable) {
    val stored = vault.read() ?: return@withContext
    try {
      persist(api.refresh(mapOf("refreshToken" to stored.token), stored.requestId))
    } catch (e: HttpException) {
      if (e.code() == 401) {
        access.token = null
        vault.clear()
      }
      throw e
    }
  }

  internal suspend fun <T> authorized(call: suspend () -> T): T {
    val started = generation
    val previous = access.token
    return try {
      call()
    } catch (e: HttpException) {
      if (e.code() != 401) throw e
      lock.withLock {
        if (started != generation) throw CancellationException("Сессия сменилась")
        if (previous == access.token) rotate()
        currentCoroutineContext().ensureActive()
        if (access.token == null) throw e
        call()
      }
    }
  }

  internal suspend fun restore(): Boolean = lock.withLock {
    if (access.token == null) rotate()
    access.token != null
  }

  internal suspend fun logout() = lock.withLock {
    val refresh = vault.read()?.token
    vault.clear()
    generation++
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
