package ru.ligalive.android

import org.junit.Assert.assertEquals
import org.junit.Test
import ru.ligalive.android.domain.model.Filters
import ru.ligalive.android.domain.model.Options
import ru.ligalive.android.ui.FeedFilter

class FeedFilterTest {
  private val filters = Filters("Орлов", setOf("Самбо"), setOf("RU-NVS"), setOf(2010, 2012))

  @Test fun changingOneFilterPreservesSearchAndOtherSelections() {
    assertEquals(filters.copy(sports = emptySet()), FeedFilter.Sport.applyTo(filters, emptySet()))
    assertEquals(filters.copy(regions = setOf("RU-ALT")), FeedFilter.Region.applyTo(filters, setOf("RU-ALT")))
    assertEquals(filters.copy(years = setOf(2011)), FeedFilter.Year.applyTo(filters, setOf("2011")))
  }

  @Test fun yearOptionsMatchSelectedValues() {
    val options = Options(birthYears = listOf(2010, 2012))
    assertEquals(listOf("2010", "2012"), FeedFilter.Year.values(options))
    assertEquals(setOf("2010", "2012"), FeedFilter.Year.selection(filters))
  }
}
