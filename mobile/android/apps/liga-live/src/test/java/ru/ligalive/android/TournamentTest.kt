package ru.ligalive.android

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.data.toDomain

class TournamentTest {
  private val card = TournamentDto(
    "e", "Кубок", "Самбо", "2026-03-10", "2026-03-11", level = "local",
    venues = listOf(MatDto(1), MatDto(2, "/live", 3)),
    catalog = CatalogDto("local", "broadcasting", disciplines = emptyList(), ageGroups = emptyList(),
      liveCount = 1, recordingCount = 1, boutCount = 3, finishedCount = 1)
  )

  @Test fun onlyAvailableCamerasOpenAndPendingDatesAreHidden() {
    val event = card.copy(datesPending = true).toDomain()
    assertNull(event.start)
    assertNull(event.end)
    assertEquals(listOf(2), event.mats.filter { it.streaming }.map { it.number })
    assertEquals(listOf("schedule", "matches", "results", "recordings"), event.sections)
  }

  @Test fun externalCardsOnlyRequestAvailableProtocols() {
    val info = card.catalog.copy(source = "historical", marker = "finished", liveCount = 0, recordingCount = 0)
    assertEquals(listOf("results"), card.copy(catalog = info).toDomain().sections)
    val upcoming = info.copy(source = "uww", marker = "upcoming")
    assertTrue(card.copy(catalog = upcoming).toDomain().sections.isEmpty())
    val published = upcoming.copy(categories = listOf(CategoryDto("x:y", "60 кг")))
    assertEquals(listOf("schedule", "matches"), card.copy(catalog = published).toDomain().sections)
  }
}
