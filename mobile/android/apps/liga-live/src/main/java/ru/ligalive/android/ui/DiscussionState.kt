package ru.ligalive.android.ui

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException
import ru.ligalive.android.R
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.account.LoadProfile
import ru.ligalive.android.domain.model.Discussion
import ru.ligalive.android.domain.model.Message

@HiltViewModel
class DiscussionViewModel @Inject constructor(
  private val repository: DiscussionRepository, private val loadProfile: LoadProfile
) : ViewModel() {
  internal fun open(room: Discussion) = DiscussionState(repository, room, loadProfile)
}

internal class DiscussionState(
  private val repository: DiscussionRepository, private val room: Discussion, private val loadProfile: LoadProfile
) {
  private val comments = room as? Discussion.Comments
  private val changes = Channel<Unit>(Channel.CONFLATED)
  private val lock = Mutex()
  private var connection: RoomConnection? = null
  private var ttl = 180
  private var pages = 1
  private var receipt: CompletableDeferred<Unit>? = null
  var rows by mutableStateOf(emptyList<Message>())
    private set
  var draft by mutableStateOf("")
  var author by mutableStateOf<String?>(null)
    private set
  var profileFailed by mutableStateOf(false)
    private set
  var ready by mutableStateOf(false)
    private set
  var enabled by mutableStateOf(true)
    private set
  var busy by mutableStateOf(false)
    private set
  var error by mutableStateOf<Int?>(null)
    private set
  var more by mutableStateOf(false)
    private set
  val canSend get() = ready && enabled && !busy && draft.isNotBlank() &&
    (comments != null || author != null)

  suspend fun observe() = coroutineScope {
    val socket = repository.connection(room)
    connection = socket
    ready = false
    error = null
    if (comments != null) {
      launch {
        while (isActive) {
          refresh()
          // Старые серверы не присылают comments_changed.
          withTimeoutOrNull(15000) { changes.receive() }
        }
      }
    } else {
      author = null
      profileFailed = false
      launch {
        try {
          author = loadProfile().displayName.trim().ifEmpty { null }
          profileFailed = author == null
        } catch (_: RepositoryException) {
          profileFailed = true
        }
      }
      launch {
        delay(10000)
        if (!ready) error = R.string.discussion_unavailable
        while (isActive) {
          delay(30000)
          rows = rows.filter { it.time > System.currentTimeMillis() - ttl * 60000L }
        }
      }
    }
    try {
      socket.updates().collect { update ->
        when (update) {
          RoomUpdate.Refresh -> changes.trySend(Unit)
          RoomUpdate.Unavailable, RoomUpdate.Disconnected -> {
            ready = false
            rows = emptyList()
            error = R.string.discussion_unavailable
          }
          is RoomUpdate.History -> {
            rows = update.rows.asReversed()
            ready = true
            error = null
          }
          is RoomUpdate.Enabled -> enabled = update.value
          is RoomUpdate.Lifetime -> ttl = update.minutes
          is RoomUpdate.Incoming -> if (ready) {
            val row = update.row
            rows = listOf(row) + rows.filterNot { it.id == row.id }.take(499)
            if (author == row.author && draft.trim() == row.text) receipt?.complete(Unit)
          }
        }
      }
    } finally {
      connection = null
      ready = false
    }
  }

  private suspend fun refresh(extra: Boolean = false) = lock.withLock {
    val target = comments ?: return@withLock
    try {
      var cursor: String? = null
      val fresh = mutableListOf<Message>()
      for (page in 1..(pages + if (extra) 1 else 0)) {
        val (items, next) = repository.page(target, cursor)
        fresh += items
        cursor = next
        if (next == null) break
      }
      if (extra) pages++
      rows = fresh.distinctBy { it.id }
      more = cursor != null
      ready = true
      if (error != R.string.discussion_send_error) error = null
    } catch (e: RepositoryException) {
      ready = false
      val status = (e.cause as? HttpException)?.code()
      if (status in listOf(401, 403, 404)) rows = emptyList()
      error = if (status == 403) R.string.discussion_disabled else R.string.discussion_unavailable
    }
  }

  suspend fun loadMore() {
    if (!more || busy) return
    busy = true
    try { refresh(true) } finally { busy = false }
  }

  suspend fun submit(deleteId: String? = null) {
    if (busy || !ready || !enabled || (deleteId == null && !canSend)) return
    busy = true
    error = null
    val text = draft.trim()
    try {
      if (comments != null) {
        lock.withLock {
          if (deleteId == null) {
            val row = repository.post(comments, text)
            rows = listOf(row) + rows.filterNot { it.id == row.id }
            draft = ""
          } else {
            repository.delete(comments, deleteId)
            rows = rows.filterNot { it.id == deleteId }
          }
        }
        changes.trySend(Unit)
      } else {
        val name = author ?: return
        val ack = CompletableDeferred<Unit>()
        receipt = ack
        // Gateway подтверждает запись обратным событием message. Не повторяем отправку автоматически.
        if (connection?.send(name, text) == true && withTimeoutOrNull(8000) { ack.await() } != null) {
          draft = ""
        } else error = R.string.discussion_send_error
      }
    } catch (e: RepositoryException) {
      error = R.string.discussion_send_error
    } finally {
      receipt = null
      busy = false
    }
  }
}
