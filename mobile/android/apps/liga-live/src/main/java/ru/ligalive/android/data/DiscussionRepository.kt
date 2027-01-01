package ru.ligalive.android.data

import io.socket.client.IO
import io.socket.client.Socket
import java.time.Instant
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.*
import org.json.JSONObject
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*

internal sealed interface RoomUpdate {
  data class History(val rows: List<Message>) : RoomUpdate
  data class Incoming(val row: Message) : RoomUpdate
  data class Enabled(val value: Boolean) : RoomUpdate
  data class Lifetime(val minutes: Int) : RoomUpdate
  data object Unavailable : RoomUpdate
  data object Disconnected : RoomUpdate
  data object Refresh : RoomUpdate
}

private fun ChatDto.message() = Message(id, nickname, content, Instant.parse(createdAt).toEpochMilli())
private fun CommentDto.message() = Message(id, author, text, Instant.parse(createdAt).toEpochMilli(), mine)

class DiscussionRepository @Inject constructor(private val api: Api, private val sessions: SessionManager) {
  internal suspend fun page(room: Discussion.Comments, cursor: String?) = repositoryCall {
    val page = sessions.authorized { api.comments(room.event, room.bout, cursor) }
    page.items.map { it.message() } to page.nextCursor
  }

  internal suspend fun post(room: Discussion.Comments, text: String) = repositoryCall {
    sessions.authorized { api.comment(room.event, room.bout, mapOf("text" to text)) }.message()
  }

  internal suspend fun delete(room: Discussion.Comments, id: String) = repositoryCall {
    sessions.authorized { api.deleteComment(room.event, room.bout, id) }
  }

  internal fun connection(room: Discussion) = RoomConnection(room)
}

// Один сокет на открытое обсуждение. Комментарии всегда читаются с правами текущего зрителя.
internal class RoomConnection(private val room: Discussion) {
  private val chat = room as? Discussion.Chat
  private val socket = IO.socket(BuildConfig.API + if (chat == null) "scoreboard" else "chat",
    IO.Options().apply { forceNew = true })

  fun send(name: String, text: String): Boolean {
    if (chat == null || !socket.connected()) return false
    socket.emit("message", JSONObject().put("nickname", name).put("content", text))
    return true
  }

  fun updates() = callbackFlow<RoomUpdate> {
    socket.on(Socket.EVENT_CONNECT) {
      val join = JSONObject().put("eventId", room.event)
      if (chat != null) join.put("orgSlug", chat.org).put("streamSlug", chat.stream)
      socket.emit("join", join)
      if (chat == null) trySend(RoomUpdate.Refresh)
    }
    if (room is Discussion.Comments) {
      socket.on("comments_changed") { args ->
        val data = args.firstOrNull() as? JSONObject
        if (data?.optString("eventId") == room.event && data.optString("boutId") == room.bout)
          trySend(RoomUpdate.Refresh)
      }
    } else {
      socket.on(Socket.EVENT_DISCONNECT) { trySend(RoomUpdate.Disconnected) }
      socket.on(Socket.EVENT_CONNECT_ERROR) { trySend(RoomUpdate.Disconnected) }
      socket.on("error") { trySend(RoomUpdate.Unavailable) }
      socket.on("access_changed") { trySend(RoomUpdate.Unavailable) }
      socket.on("chat_enabled") { trySend(RoomUpdate.Enabled(it.firstOrNull() != false)) }
      socket.on("chat_ttl") { args ->
        (args.firstOrNull() as? Number)?.toInt()?.takeIf { it > 0 }?.let { trySend(RoomUpdate.Lifetime(it)) }
      }
      socket.on("chat_cleared") { trySend(RoomUpdate.History(emptyList())) }
      socket.on("history") { args ->
        runCatching { json.decodeFromString<List<ChatDto>>(args.first().toString()).map { it.message() } }
          .onSuccess { trySend(RoomUpdate.History(it)) }.onFailure { trySend(RoomUpdate.Unavailable) }
      }
      socket.on("message") { args ->
        runCatching { json.decodeFromString<ChatDto>(args.first().toString()).message() }
          .onSuccess { trySend(RoomUpdate.Incoming(it)) }
      }
    }
    socket.connect()
    awaitClose { socket.off(); socket.disconnect() }
  }.flowOn(Dispatchers.IO)
}
