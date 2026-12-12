package ru.ligalive.android.data

import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import retrofit2.HttpException
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.domain.*
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class LigaRepository @Inject constructor(
  private val api: Api, private val vault: Vault, private val access: Access
) : Repository {
  private val lock = Mutex()

  private suspend fun save(session: Session) {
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

  private suspend fun <T> authorized(call: suspend () -> T): T {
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

  private suspend fun viewer(session: Session): Account {
    val account = requireNotNull(session.account)
    if (!account.needsConsent && (account.needsContextSelection || session.orgId != null)) {
      val personal = authorized { api.personal(mapOf("orgId" to null)) }
      save(personal)
      return requireNotNull(personal.account)
    }
    return account
  }

  override suspend fun restore(): Account? {
    lock.withLock { if (access.token == null) rotate() }
    if (access.token == null) return null
    return viewer(authorized { api.me() })
  }

  override suspend fun login(email: String, password: String): Account {
    val session = api.login(mapOf("login" to email.trim(), "password" to password))
    requireNotNull(session.account)
    save(session)
    return viewer(session)
  }

  override suspend fun register(email: String, password: String, name: String) =
    api.register(Registration(email.trim(), password, name.trim(), BuildConfig.CONSENT))

  override suspend fun accept(version: String): Account {
    authorized { api.accept(Consent(version)) }
    return viewer(authorized { api.me() })
  }

  override suspend fun logout() = lock.withLock {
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

  override suspend fun profile() = authorized { api.profile() }
  override suspend fun options() = authorized { api.options() }
  override suspend fun page(filters: Filters, cursor: String?) = authorized {
    api.page(filters.q.trim().ifEmpty { null }, filters.sports.toList(),
      filters.regions.toList(), filters.years.toList(), cursor)
  }
  override suspend fun like(bout: Bout) = authorized {
    if (bout.liked) api.unlike(bout.eventId, bout.id) else api.like(bout.eventId, bout.id)
  }

  override fun scores(eventId: String) = callbackFlow<Score> {
    val socket = IO.socket(BuildConfig.API + "scoreboard", IO.Options().apply { forceNew = true })
    val wake = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)
    val joined = java.util.concurrent.atomic.AtomicBoolean()
    for (name in listOf("bout_score", "bout_status")) {
      socket.on(name) { args ->
        val data = args.firstOrNull() as? JSONObject
        if (data?.optString("eventId") == eventId) {
          runCatching { json.decodeFromString<Score>(data.toString()) }.getOrNull()?.let { trySend(it) }
        }
      }
    }
    socket.on(Socket.EVENT_DISCONNECT) { joined.set(false); wake.trySend(Unit) }
    socket.on(Socket.EVENT_CONNECT) { wake.trySend(Unit) }
    socket.connect()
    val polling = launch {
      while (isActive) {
        if (socket.connected() && !joined.get()) {
          val ack = CompletableDeferred<Boolean>()
          socket.emit("join", JSONObject().put("eventId", eventId), Ack {
            ack.complete((it.firstOrNull() as? JSONObject)?.optBoolean("ok") == true)
          })
          joined.set(withTimeoutOrNull(2500) { ack.await() } == true && socket.connected())
        }
        try {
          var cursor: String? = null
          do {
            val page = api.scoreboard(eventId, cursor)
            page.items.forEach { send(it) }
            cursor = page.nextCursor
          } while (cursor != null)
        } catch (_: IOException) {
          joined.set(false)
        } catch (_: HttpException) {
          joined.set(false)
        }
        withTimeoutOrNull(if (joined.get()) 60000L else 5000L) { wake.receive() }
      }
    }
    awaitClose { polling.cancel(); socket.off(); socket.disconnect() }
  }
}
