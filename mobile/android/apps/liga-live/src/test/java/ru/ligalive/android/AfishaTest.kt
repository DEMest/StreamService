package ru.ligalive.android

import org.junit.Assert.*
import org.junit.Test
import ru.ligalive.android.ui.posterStyle

class AfishaTest {
  @Test fun wrestlingStylesTakePriorityOverGenericWrestling() {
    assertEquals("throw", posterStyle("Вольная борьба").art)
    assertEquals("clinch", posterStyle("Греко-римская борьба").art)
    assertEquals("freestyle", posterStyle("Women's wrestling").art)
    assertEquals("duel", posterStyle("Борьба").art)
  }

  @Test fun unknownDisciplinesKeepNeutralArtwork() {
    assertEquals("boxing", posterStyle("Бокс").art)
    assertNull(posterStyle("Кикбоксинг").art)
    assertNull(posterStyle("").art)
  }
}
