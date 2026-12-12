package ru.ligalive.android

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.ui.AuthForm

class AppStateTest {
  private val bout = Bout("b", "e", "Кубок", "Самбо", BoutStatus.Live, score = Score(1, 2),
    revision = 3, like = Like(false, 0))

  @Test fun livePeriodUsesSameRevisionSnapshotAndClearsAtFinish() {
    val update = BoutUpdate("b", 3, bout.score, BoutStatus.Live, PeriodClock(2, 90000, true, 0))
    val synced = bout.update(update)
    assertEquals(2, synced.period)
    assertSame(synced, synced.update(update))
    assertSame(synced, synced.update(update.copy(revision = 2)))
    assertNull(synced.update(update.copy(revision = 4, status = BoutStatus.Finished)).period)
  }

  @Test fun registrationUsesUtf8ByteLimit() {
    val form = AuthForm(true, "a@example.org", "я".repeat(36), "Имя", true)
    assertTrue(form.isValid(true))
    assertFalse(form.copy(password = form.password + "x").isValid(true))
    assertFalse(form.copy(agreed = false).isValid(true))
    assertFalse(form.isValid(false))
  }

  @Test fun switchingModeClearsPasswordAndConsent() {
    val form = AuthForm(true, "a@example.org", "password", "Имя", true)
    assertEquals(AuthForm(email = form.email, name = form.name), form.switchTo(false))
    assertTrue(AuthForm(password = "x").isValid(true))
  }

  @Test fun scoreUpdateOnlyReplacesMatchingRow() {
    val rows = listOf(bout, bout.copy(id = "c"))
    val update = BoutUpdate("b", 4, Score(5, 6), BoutStatus.Finished)
    assertSame(rows, rows.withUpdate(update.copy(id = "missing")))
    assertSame(rows, rows.withUpdate(update.copy(revision = 3)))
    val updated = rows.withUpdate(update)
    assertEquals(Score(5, 6), updated.first().score)
    assertEquals(BoutStatus.Finished, updated.first().status)
    assertEquals(4L, updated.first().revision)
    assertSame(bout.like, updated.first().like)
    assertSame(rows.last(), updated.last())
    assertEquals(1, rows.first().score.red)
  }

  @Test fun paginationPreservesExistingLiveScoresAndOrder() {
    val next = bout.copy(id = "c")
    assertEquals(listOf(bout, next), listOf(bout).appendPage(listOf(bout.copy(score = Score(0, 2)), next, next)))
  }
}
