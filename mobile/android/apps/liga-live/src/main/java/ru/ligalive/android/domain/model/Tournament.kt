package ru.ligalive.android.domain.model

import java.time.Instant

data class Tournament(
  val id: String, val title: String, val sport: String, val marker: String,
  val start: String?, val end: String?, val hours: String, val zone: String?,
  val location: String, val address: String?, val level: String, val ages: String,
  val participants: Int?, val live: Int, val recordings: Int, val bouts: Int,
  val mats: List<Mat>, val source: String, val finished: Int, val categories: Map<String, String>,
  val documents: Map<String, String>, val unavailable: Boolean, val partner: Partner?
) {
  val local get() = source == "local"
  val sections get() = buildList {
    val remote = categories.isNotEmpty()
    if ((local && bouts > finished) || (remote && marker != "finished")) add("schedule")
    if ((local && bouts > 0) || remote) add("matches")
    if ((local && finished > 0) || source == "historical" || (remote && marker != "upcoming")) add("results")
    if (recordings > 0) add("recordings")
  }

  data class Mat(val number: Int, val name: String?, val streaming: Boolean)
}

data class TournamentPage(val events: List<Tournament>, val cursor: String?, val partial: Boolean)

data class TournamentRow(
  val bout: Bout? = null, val time: Instant? = null, val label: String = "", val result: String = ""
)
