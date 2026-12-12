package ru.ligalive.android.domain.model

data class Filters(
  val query: String = "",
  val sports: Set<String> = emptySet(),
  val regions: Set<String> = emptySet(),
  val years: Set<Int> = emptySet()
)
