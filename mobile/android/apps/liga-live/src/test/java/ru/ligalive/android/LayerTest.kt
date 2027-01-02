package ru.ligalive.android

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.json
import ru.ligalive.android.data.repositoryCall
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException
import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.FeedRepository

class LayerTest {
  @Test fun mapsNestedArchiveAndCursor() {
    val page = json.decodeFromString<PageDto<BoutDto>>("""
      {"items":[{"id":"b","eventId":"e","title":"Кубок","sport":"Самбо","status":"finished",
        "redScore":1,"blueScore":2,"revision":3,"liked":false,"likeCount":4,
        "redAthlete":{"firstName":"Иван","lastName":"Орлов"},
        "recording":{"hlsUrl":"/archive","quad":3}}],"nextCursor":"next"}
    """).toDomain()
    assertEquals("next", page.nextCursor)
    val bout = page.items.single()
    assertEquals(Athlete("Иван", "Орлов"), bout.redAthlete)
    assertEquals(Video("/archive", 3), bout.video)
    assertNull(bout.blueAthlete)
  }

  @Test fun translatesIoButPreservesCancellation() {
    val failure = assertThrows(RepositoryException::class.java) {
      runBlocking { repositoryCall { throw IOException() } }
    }
    assertEquals(Failure.Offline, failure.failure)
    assertThrows(CancellationException::class.java) {
      runBlocking { repositoryCall { throw CancellationException() } }
    }
  }

  @Test fun malformedResponseBecomesDomainFailure() {
    val error = assertThrows(RepositoryException::class.java) {
      runBlocking { repositoryCall { json.decodeFromString<BoutDto>("{}") } }
    }
    assertEquals(Failure.Unknown, error.failure)
  }

  @Test fun firstPageArrivesBeforeOptionsAndNextPageSkipsOptions() = runBlocking {
    val page = Page<Bout>(emptyList(), "next")
    val options = Options(sports = listOf("Самбо"))
    val load = LoadFeed(object : FeedRepository {
      override suspend fun page(filters: Filters, cursor: String?) = FeedPage(page)
      override suspend fun options() = options
      override suspend fun like(bout: Bout): Like = error("Unexpected like")
      override fun scores(eventId: String) = emptyFlow<BoutUpdate>()
    })
    assertEquals(listOf(FeedUpdate.Bouts(page), FeedUpdate.FiltersAvailable(options)),
      load(Filters(), null).toList())
    assertEquals(listOf(FeedUpdate.Bouts(page)), load(Filters(), "next").toList())
  }
}
