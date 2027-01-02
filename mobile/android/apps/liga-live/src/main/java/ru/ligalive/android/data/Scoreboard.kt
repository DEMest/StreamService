package ru.ligalive.android.data

import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.serialization.SerializationException
import org.json.JSONObject
import retrofit2.HttpException
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.domain.model.BoutUpdate
import ru.ligalive.android.data.dto.ScoreDto
import ru.ligalive.android.data.dto.toDomain

internal fun Api.observeScores(eventId: String) = callbackFlow<BoutUpdate> {
  val socket = IO.socket(BuildConfig.API + "scoreboard", IO.Options().apply { forceNew = true })
  val wake = Channel<Unit>(Channel.CONFLATED)
  val joined = AtomicBoolean()
  for (name in listOf("bout_score", "bout_status")) {
    socket.on(name) { args ->
      val data = args.firstOrNull() as? JSONObject
      if (data?.optString("eventId") == eventId) {
        runCatching { json.decodeFromString<ScoreDto>(data.toString()).toDomain() }.getOrNull()?.let { trySend(it) }
      }
    }
  }
  socket.on(Socket.EVENT_DISCONNECT) { joined.set(false); wake.trySend(Unit) }
  socket.on(Socket.EVENT_CONNECT) { wake.trySend(Unit) }
  socket.connect()
  val polling = launch {
    var since: Long? = null
    while (isActive) {
      if (socket.connected() && !joined.get()) {
        joined.set(socket.joinEvent(eventId))
      }
      try {
        // Первый снимок включает весь архив. Затем запрашиваем только текущие и изменённые схватки.
        val snapshot = currentScores(eventId, since)
        snapshot.items.forEach { send(it.toDomain()) }
        if (since == null) readScores(eventId) { send(it) }
        since = snapshot.serverTime
      } catch (_: IOException) {
        joined.set(false)
      } catch (_: SerializationException) {
        // Повреждённый снимок не должен прерывать подписку на табло.
        joined.set(false)
      } catch (_: HttpException) {
        joined.set(false)
      }
      withTimeoutOrNull(if (joined.get()) 60000L else 5000L) { wake.receive() }
    }
  }
  awaitClose { polling.cancel(); socket.off(); socket.disconnect() }
}.flowOn(Dispatchers.IO)

private suspend fun Socket.joinEvent(eventId: String): Boolean {
  val ack = CompletableDeferred<Boolean>()
  emit("join", JSONObject().put("eventId", eventId), Ack {
    ack.complete((it.firstOrNull() as? JSONObject)?.optBoolean("ok") == true)
  })
  return withTimeoutOrNull(2500) { ack.await() } == true && connected()
}

private suspend fun Api.readScores(eventId: String, emit: suspend (BoutUpdate) -> Unit) {
  var cursor: String? = null
  do {
    val page = scoreboard(eventId, cursor)
    page.items.forEach { emit(it.toDomain()) }
    cursor = page.nextCursor
  } while (cursor != null)
}
