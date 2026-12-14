package ru.ligalive.android.domain.model

data class Athlete(
  val firstName: String, val lastName: String, val school: String? = null, val photoUrl: String? = null
)
