package ru.ligalive.android.domain.repository

import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.model.Highlight

interface BoutRepository {
  suspend fun highlights(bout: Bout): List<Highlight>
  suspend fun currentOnMat(bout: Bout): Bout?
}
