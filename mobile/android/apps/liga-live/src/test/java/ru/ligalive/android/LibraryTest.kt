package ru.ligalive.android

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.Access
import ru.ligalive.android.data.Network
import ru.ligalive.android.domain.model.Library
import ru.ligalive.android.domain.model.SavedTournament

class LibraryTest {
  private val item = SavedTournament("cup", "Кубок")
  private val live = item.copy(live = true)

  @Test fun favoritesAreIndependentAndKeepTwoHundredRecentEvents() {
    val initial = Library(subscriptions = listOf(item))
    val library = (1..201).fold(initial) { list, n -> list.toggle(item.copy(id = "e$n")) }
    assertEquals(200, library.favorites.size)
    assertEquals("e201", library.favorites.first().id)
    assertFalse(library.favorites.any { it.id == "e1" })
    assertEquals(initial, initial.toggle(live).toggle(item))
  }

  @Test fun onlyTransitionsForExistingSubscriptionsTriggerNotifications() {
    val waiting = Library(subscriptions = listOf(item), alerts = true)
    assertEquals(listOf(live), waiting.started(listOf(live, live)))
    assertTrue(waiting.started(emptyList()).isEmpty())
    assertTrue(waiting.copy(alerts = false).started(listOf(live)).isEmpty())
    assertTrue(waiting.copy(subscriptions = emptyList()).started(listOf(live)).isEmpty())
    assertTrue(waiting.copy(subscriptions = listOf(live)).started(listOf(live)).isEmpty())
    assertTrue(waiting.started(listOf(item, live.copy(id = "other"))).isEmpty())
  }

  @Test fun subscriptionApiUsesViewerRoutesAndVideoAvailability() {
    MockWebServer().use { server ->
      val api = Network.create(server.url("/").toString(), Access())
      server.enqueue(MockResponse().setBody("""{"subscribed":true}"""))
      server.enqueue(MockResponse().setBody("""{"items":[
        {"id":"cup","title":"Кубок","isLive":true},
        {"id":"open","title":"Открытый","hasLiveVideo":true}
      ],"nextCursor":"more"}"""))
      server.enqueue(MockResponse().setBody("""{"subscribed":false}"""))
      runBlocking {
        assertTrue(api.subscribe(item.id).subscribed)
        val page = api.subscriptions("first")
        assertEquals("more", page.nextCursor)
        assertEquals(listOf(false, true), page.items.map { it.hasLiveVideo })
        assertFalse(api.unsubscribe(item.id).subscribed)
      }
      val put = server.takeRequest()
      assertEquals("PUT", put.method)
      assertEquals("/v1/public/events/cup/subscription", put.path)
      assertEquals("/v1/me/event-subscriptions?limit=100&cursor=first", server.takeRequest().path)
      val delete = server.takeRequest()
      assertEquals("DELETE", delete.method)
      assertEquals(put.path, delete.path)
    }
  }
}
