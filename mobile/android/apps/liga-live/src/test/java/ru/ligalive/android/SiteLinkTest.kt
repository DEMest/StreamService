package ru.ligalive.android

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.domain.model.Library
import ru.ligalive.android.domain.model.SavedTournament

class SiteLinkTest {
  @Test fun shareAndOpenOnlyPublicSiteUrls() {
    val targets = listOf(SiteLink.Event("cup"), SiteLink.Event("historical:" + "A".repeat(32) + ":2020"),
      SiteLink.Live("cup", 2), SiteLink.Live("cup", null), SiteLink.Fight("cup", "bout_2"),
      SiteLink.Stream("test-org", "mat-1"))
    for (target in targets) assertEquals(target, siteLink(target.url))
    assertEquals(SiteLink.Live("cup", null), siteLink("https://liga-live.ru/events/cup?tab=broadcasts"))
    for (invalid in listOf("http://liga-live.ru/events/cup", "https://liga-live.ru.example/events/cup",
      "https://evil@liga-live.ru/watch/org/slug", "https://liga-live.ru/watch/org/slug?key=private",
      "https://liga-live.ru/events/%2e%2e", "https://liga-live.ru/events/cup?boutId=a&boutId=b",
      "https://liga-live.ru/events/cup/multiview?venueNumber=-1", "https://liga-live.ru/events/id%2Fother",
      "https://liga-live.ru/watch/org/archive", "https://liga-live.ru/profile#resetPassword=token")) {
      assertNull(siteLink(invalid))
    }
  }

  @Test fun previewRequiresDefaultBrowserOrExplicitChoice() {
    val browsers = linkedSetOf("other", "preferred")
    assertEquals("preferred", preferredBrowser("preferred", browsers))
    assertNull(preferredBrowser("resolver", browsers))
    assertNull(preferredBrowser(null, setOf("other")))
    assertNull(preferredBrowser("preferred", emptySet()))
  }

  @Test fun oldBookmarksImportOnceAndOfflineEditsCoalesce() {
    val first = SavedTournament("one", "Первый")
    val second = SavedTournament("two", "Второй")
    val legacy = Library(favorites = listOf(second, first))
    assertEquals(listOf("one", "two"), legacy.additions())
    val synced = legacy.copy(favoritesImported = true)
    assertTrue(synced.additions().isEmpty())
    val removed = synced.queue(first)
    assertEquals(listOf("one"), removed.pendingRemovals)
    assertEquals(listOf("one"), removed.queue(first).additions())
    assertTrue(removed.queue(first).pendingRemovals.isEmpty())
    assertEquals(listOf("two"), legacy.queue(first).additions())
  }
}
