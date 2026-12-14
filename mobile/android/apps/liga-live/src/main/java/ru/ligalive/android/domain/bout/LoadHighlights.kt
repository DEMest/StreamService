package ru.ligalive.android.domain.bout

import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.repository.BoutRepository

class LoadHighlights(private val repository: BoutRepository) {
  fun supports(bout: Bout) = bout.recording != null

  suspend operator fun invoke(bout: Bout) =
    if (supports(bout)) repository.highlights(bout) else emptyList()
}
