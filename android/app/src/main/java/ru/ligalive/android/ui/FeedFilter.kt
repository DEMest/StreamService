package ru.ligalive.android.ui

import androidx.annotation.StringRes
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Filters
import ru.ligalive.android.domain.model.Options

enum class FeedFilter(@StringRes val label: Int, @StringRes val heading: Int = label) {
  Sport(R.string.sport), Region(R.string.region), Year(R.string.age, R.string.birth_year);

  fun selection(filters: Filters): Set<String> = when (this) {
    Sport -> filters.sports
    Region -> filters.regions
    Year -> filters.years.mapTo(linkedSetOf(), Int::toString)
  }

  fun values(options: Options): List<String> = when (this) {
    Sport -> options.sports
    Region -> options.regionCodes
    Year -> options.birthYears.map(Int::toString)
  }

  fun applyTo(filters: Filters, selected: Set<String>): Filters = when (this) {
    Sport -> filters.copy(sports = selected)
    Region -> filters.copy(regions = selected)
    Year -> filters.copy(years = selected.mapTo(linkedSetOf(), String::toInt))
  }
}
