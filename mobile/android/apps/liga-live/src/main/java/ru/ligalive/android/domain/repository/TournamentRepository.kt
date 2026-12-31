package ru.ligalive.android.domain.repository

import ru.ligalive.android.domain.model.*

interface TournamentRepository {
  suspend fun list(filters: Map<String, String>, cursor: String?): TournamentPage
  suspend fun detail(id: String): Tournament
  suspend fun rows(event: Tournament, section: String, mat: Int?, category: String?, cursor: String?): Page<TournamentRow>
}
