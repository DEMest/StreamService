package ru.ligalive.android

import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.domain.bout.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.BoutRepository
import ru.ligalive.android.ui.detail.*

class BoutDetailTest {
  private val archive = Bout("a", "e", "Кубок", "Самбо", BoutStatus.Finished, score = Score(2, 1),
    revision = 2, like = Like(false, 0), venueNumber = 1)
  private val live = archive.copy(id = "b", status = BoutStatus.Live)
  private var current: Bout? = live
  private val repository = object : BoutRepository {
    override suspend fun highlights(bout: Bout): List<Highlight> {
      checkNotNull(bout.recording)
      return listOf(Highlight(2, 1000))
    }
    override suspend fun currentOnMat(bout: Bout) = current
  }
  private val highlights = LoadHighlights(repository)
  private val observe = ObserveCurrentMat(repository)

  @Test fun highlightsRequireRecording() = runBlocking {
    assertTrue(highlights(archive).isEmpty())
    assertEquals(listOf(Highlight(2, 1000)), highlights(archive.copy(recording = Video("/vod"))))
  }

  @Test fun onlyAnotherLiveBoutOnTheSameMatAndEventIsEligible() = runBlocking {
    assertEquals(live, observe(archive).first())
    for (wrong in listOf(live.copy(eventId = "other"), live.copy(venueNumber = 3),
      live.copy(id = archive.id), live.copy(status = BoutStatus.Waiting))) {
      current = wrong
      assertNull(observe(archive).first())
    }
    assertTrue(observe(live).toList().isEmpty())
    assertTrue(observe(archive.copy(venueNumber = null)).toList().isEmpty())
  }

  @Test fun viewModelResetsArchiveWhenBoutIsLive() = runBlocking {
    val vm = BoutDetailViewModel(highlights, observe)
    vm.flip(live)
    assertFalse(vm.ui.value.back)
    vm.flip(archive)
    assertTrue(vm.ui.value.back)
    assertEquals(Moments.Ready(emptyList()), vm.ui.value.moments)
    val job = launch(start = CoroutineStart.UNDISPATCHED) { vm.observeMat(archive) }
    assertEquals(live, vm.ui.value.live)
    job.cancelAndJoin()
    vm.observeMat(live)
    assertEquals(BoutDetailUiState(), vm.ui.value)
  }
}
