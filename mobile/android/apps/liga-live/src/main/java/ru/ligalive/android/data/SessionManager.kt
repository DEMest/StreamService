package ru.ligalive.android.data

import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.serialization.json.*
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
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
  private val api: Api, internal val vault: Vault, private val access: Access
) {
  private val lock = Mutex()
  internal val confirmation = MutableStateFlow(false)

  private fun checkConfirmation(e: HttpException, started: Long) {
    if (e.code() != 403) return
    val body = e.response()?.errorBody()?.string() ?: return
    val code = runCatching { json.parseToJsonElement(body).jsonObject["code"]?.jsonPrimitive?.content }.getOrNull()
    if (code == "SESSION_CONFIRM_REQUIRED" && started == generation) {
      confirmation.value = true
      throw RepositoryException(Failure.Confirmation, e)
    }
  }
  // Ротация JWT не меняет сессию. Новый вход и выход отменяют повторы старых запросов.
  @Volatile private var generation = 0L

  internal suspend fun save(session: SessionDto, contextChange: Boolean = false) = lock.withLock {
    persist(session, contextChange)
    if (!contextChange) {
      generation++
      confirmation.value = false
    }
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
      checkConfirmation(e, generation)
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
      checkConfirmation(e, started)
      if (e.code() != 401) throw e
      lock.withLock {
        if (started != generation) throw CancellationException("Сессия сменилась")
        if (previous == access.token) rotate()
        currentCoroutineContext().ensureActive()
        if (access.token == null) throw e
        try { call() } catch (retry: HttpException) {
          checkConfirmation(retry, started)
          throw retry
        }
      }
    }
  }

  internal suspend fun restore(): Boolean = lock.withLock {
    if (access.token == null) rotate()
    access.token != null
  }

  internal suspend fun <T> withRefresh(block: suspend (String) -> T): T = lock.withLock {
    val token = vault.read()?.token ?: throw RepositoryException(
      Failure.Unauthorized, IllegalStateException("Нет сессии"))
    block(token)
  }

  internal suspend fun logout() = lock.withLock {
    val refresh = vault.read()?.token
    vault.clear()
    generation++
    confirmation.value = false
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
