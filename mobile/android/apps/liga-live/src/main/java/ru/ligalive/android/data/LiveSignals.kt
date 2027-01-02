package ru.ligalive.android.data

import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.serialization.Serializable
import okhttp3.*
import ru.ligalive.android.BuildConfig

@Serializable
private class Snapshot(val live: Set<String>? = null)

// Отдельное публичное соединение не передаёт JWT и не занимает очередь запросов плеера.
internal class LiveSignals(private val base: String = BuildConfig.API) {
  private val client = OkHttpClient.Builder().followRedirects(false)
    .readTimeout(45, TimeUnit.SECONDS).build()

  fun snapshots() = callbackFlow<Set<String>> {
    val request = Request.Builder().url(base + "v1/public/live-events")
      .header("Accept", "text/event-stream").build()
    val call = client.newCall(request)
    call.enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) { close(e) }

      override fun onResponse(call: Call, response: Response) {
        try {
          response.use {
            if (!it.isSuccessful || it.body?.contentType()?.subtype != "event-stream") {
              throw IOException("Нет потока уведомлений")
            }
            val source = requireNotNull(it.body).source()
            while (!call.isCanceled()) {
              val line = source.readUtf8LineStrict(1024 * 1024L)
              if (line.startsWith("data:")) {
                val data = json.decodeFromString<Snapshot>(line.substring(5).trim())
                data.live?.let { ids -> trySend(ids) }
              }
            }
          }
        } catch (e: Exception) {
          close(e)
        }
      }
    })
    awaitClose { call.cancel() }
  }.conflate()
}
