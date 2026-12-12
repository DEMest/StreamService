 package ru.ligalive.android.ui

import ru.ligalive.android.domain.model.*

enum class Stage { Splash, Login, Consent, Home, Offline }
data class State(
  val stage: Stage = Stage.Splash, val consent: String = "",
  val busy: Boolean = false, val error: String? = null, val sent: Boolean = false,
  val currentLive: Bout? = null,
  val bouts: List<Bout> = emptyList(), val filters: Filters = Filters(),
  val options: Options = Options(), val cursor: String? = null, val profile: Profile? = null
)
