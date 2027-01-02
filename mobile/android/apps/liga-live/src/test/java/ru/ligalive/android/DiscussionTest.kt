package ru.ligalive.android

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.json
import ru.ligalive.android.domain.model.*

class DiscussionTest {
  private val url = "/api/v1/public/orgs/a/streams/one/live/hls/master.m3u8"
  private val bout = Bout("b", "cup", "Турнир", "Самбо", BoutStatus.Live,
    score = Score(0, 0), revision = 1, like = Like(false, 0), live = Video(url))

  @Test fun liveRoomUsesTournamentAndPublicStreamOnly() {
    val room = Discussion.Chat("cup", "a", "one")
    assertEquals(room, bout.discussion())
    assertEquals(room, chatFor("cup", Video("https://liga-live.ru$url", 3)))
    assertEquals(Discussion.Chat("cup", "a", ""), chatFor("cup", Video(url.replace("/streams/one", ""))))
    assertNull(chatFor("cup", Video("$url?key=test")))
    assertNull(chatFor("cup", Video(url.replace("/live", "/private/key/live"))))
    assertNull(bout.copy(status = BoutStatus.Waiting).discussion())
  }

  @Test fun finishedBoutRequiresItsOwnRecording() {
    val done = bout.copy(status = BoutStatus.Finished)
    assertNull(done.discussion())
    assertEquals(Discussion.Comments("cup", "b"), done.copy(recording = Video("/vod")).discussion())
  }

  @Test fun commentsKeepServerOwnershipAndPagination() {
    val page = json.decodeFromString<PageDto<CommentDto>>("""
      {"signedIn":true,"items":[{"author":"Зритель","id":"c","mine":false,
       "text":"Бросок","createdAt":"2026-12-01T10:00:00Z"}],"nextCursor":"older"}
    """)
    assertFalse(page.items.single().mine)
    assertEquals("older", page.nextCursor)
  }
}
