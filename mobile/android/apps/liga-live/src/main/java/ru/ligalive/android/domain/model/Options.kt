package ru.ligalive.android.domain.model

data class Options(
  val sports: List<String> = emptyList(),
  val regionCodes: List<String> = emptyList(),
  val birthYears: List<Int> = emptyList(),
  val limited: Boolean = false,
  val filtersAvailable: Boolean = true
)
