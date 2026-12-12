package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.detail.clock
import ru.ligalive.android.ui.detail.winnerName

@Composable
fun Badge(b: Bout, modifier: Modifier = Modifier) {
  val (text, color) = when (b.status) {
    BoutStatus.Live -> "●  LIVE" to Red
    BoutStatus.Finished -> "АРХИВ" to Color(0xFF2E323C)
    BoutStatus.Waiting -> "●  ОЖИДАНИЕ" to Green
  }
  Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(text, Modifier.background(color, CircleShape).padding(horizontal = 10.dp, vertical = 5.dp),
      fontSize = 11.sp, color = if (color == Green) Ink else Color.White)
    Text(b.title, fontSize = 12.sp, color = Gray, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
private fun Corner(person: Athlete?, red: Boolean, large: Boolean, modifier: Modifier = Modifier) {
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val ring = if (red) Color(0xFFD32F2F) else Color(0xFF1976D2)
    Box(Modifier.size(if (large) 56.dp else 40.dp).clip(CircleShape).border(if (large) 3.dp else 2.dp, ring, CircleShape),
      contentAlignment = Alignment.Center) {
      Text(person?.let { it.firstName.take(1) + it.lastName.take(1) } ?: "?", fontWeight = Extra)
      person?.photoUrl?.let { AsyncImage(media(it), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
    }
    Text(person?.lastName ?: "Участник не определён", textAlign = TextAlign.Center, fontSize = 13.sp,
      maxLines = 2, overflow = TextOverflow.Ellipsis)
    Text(person?.school.orEmpty(), color = Gray, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
fun ScoreRow(b: Bout, large: Boolean = false, modifier: Modifier = Modifier) {
  Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Corner(b.redAthlete, true, large, Modifier.weight(1f))
    Column(Modifier.weight(1.15f), horizontalAlignment = Alignment.CenterHorizontally) {
      val score = if (b.status != BoutStatus.Waiting) "${b.score.red} : ${b.score.blue}" else "– : –"
      Text(score, fontSize = if (large) 40.sp else 28.sp, fontWeight = Extra, maxLines = 1)
      if (large && b.status == BoutStatus.Finished) {
        val duration = b.archive?.durationMs?.clock()
        Text(listOfNotNull("итог", duration).joinToString(" · "), fontSize = 14.sp)
        b.winnerName()?.let { Text("победа: $it", color = Gold, fontSize = 11.sp, textAlign = TextAlign.Center) }
      } else if (b.status == BoutStatus.Live) {
        b.period?.let { Text("$it-й период", color = Gold, fontSize = 12.sp) }
      } else Text(if (b.status == BoutStatus.Finished) "итог" else "скоро", color = Gold, fontSize = 12.sp)
    }
    Corner(b.blueAthlete, false, large, Modifier.weight(1f))
  }
}

fun Bout.caption() = listOfNotNull(sport, weightClass).joinToString(" · ")

@Composable
private fun FilterBar(
  filters: Filters, options: Options, onSearch: (String) -> Unit,
  onApply: (FeedFilter, Set<String>) -> Unit, modifier: Modifier = Modifier
) {
  var opened by remember { mutableStateOf<FeedFilter?>(null) }
  var input by remember { mutableStateOf(filters.query) }
  var search by remember { mutableStateOf(input.isNotEmpty()) }
  val submit by rememberUpdatedState(onSearch)
  LaunchedEffect(input, filters.query) {
    if (input != filters.query) {
      delay(350)
      submit(input)
    }
  }
  Row(modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    IconButton({
      search = !search
      if (!search) input = ""
    }, Modifier.background(Field, CircleShape)) {
      Glyph("search", "Поиск")
    }
    FeedFilter.entries.forEach { filter ->
      val count = remember(filter, filters) { filter.selection(filters).size }
      FilterButton(filter.label, count, { opened = filter })
    }
  }
  if (search) OutlinedTextField(input, { input = it.take(120) },
    Modifier.fillMaxWidth().padding(horizontal = 16.dp), singleLine = true,
    placeholder = { Text("Спортсмен, турнир или клуб") })
  opened?.let { filter ->
    var selected by remember(filter) { mutableStateOf(filter.selection(filters)) }
    val values = remember(filter, options) { filter.values(options) }
    FilterSheet(filter.heading, values, selected, { selected = it }, { opened = null }, {
      onApply(filter, selected)
      opened = null
    })
  }
}

@Composable
private fun FilterButton(label: String, count: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
  Row(modifier.height(48.dp).clip(CircleShape).background(Panel).clickable(onClick = onClick)
    .padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(if (count > 0) "$label · $count" else label, color = if (count > 0) Gold else Color.White)
    Glyph("down", null)
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(
  title: String, values: List<String>, selected: Set<String>, onChange: (Set<String>) -> Unit,
  onDismiss: () -> Unit, onApply: () -> Unit, modifier: Modifier = Modifier
) {
  ModalBottomSheet(onDismissRequest = onDismiss, modifier = modifier) {
    Column(Modifier.padding(20.dp)) {
      Text(title, fontWeight = Bold, fontSize = 22.sp)
      if (values.isEmpty()) Hint("Нет доступных значений")
      LazyColumn(Modifier.heightIn(max = 340.dp)) {
        itemsIndexed(values, key = { index, value -> "$index:$value" }) { _, value ->
          val checked = value in selected
          Row(Modifier.fillMaxWidth().clickable {
            onChange(if (checked) selected - value else selected + value)
          }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked, null)
            Text(value, Modifier.padding(start = 16.dp))
          }
        }
      }
      TextButton({ onChange(emptySet()) }) { Text("Сбросить") }
      Primary("Применить", click = onApply)
    }
  }
}

@Composable
private fun BoutCard(bout: Bout, onOpen: (String) -> Unit, onVertical: (String) -> Unit, modifier: Modifier = Modifier) {
  val angle = remember(bout.id) { Animatable(0f) }
  val showVertical by rememberUpdatedState(onVertical)
  var flipping by remember(bout.id) { mutableStateOf(false) }
  val live = bout.status == BoutStatus.Live
  LaunchedEffect(bout.id, flipping, live) {
    if (flipping && live) {
      angle.animateTo(-62f, tween(220))
      delay(100)
      angle.animateTo(-90f, tween(100))
      showVertical(bout.id)
    }
    angle.snapTo(0f)
    flipping = false
  }
  val gesture = if (live) Modifier.verticalSwipe(down = true) { flipping = true } else Modifier
  Column(modifier.then(gesture).graphicsLayer {
    rotationX = angle.value
    cameraDistance = 400 * density
  }.fillMaxWidth().heightIn(min = 184.dp).clip(RoundedCornerShape(16.dp))
    .background(Panel).clickable(enabled = !flipping) { onOpen(bout.id) }.padding(12.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
    Badge(bout)
    ScoreRow(bout)
    Text(bout.caption(), color = Gray, fontSize = 12.sp)
  }
}

@Composable
internal fun Feed(
  s: FeedUiState, onSearch: (String) -> Unit, onApply: (FeedFilter, Set<String>) -> Unit,
  onRetry: () -> Unit, onMore: () -> Unit, onVertical: (String) -> Unit, open: (String) -> Unit,
  observe: suspend (String) -> Unit, modifier: Modifier = Modifier
) {
  val loadMore by rememberUpdatedState(onMore)
  val list = rememberLazyListState()
  var previousFilters by remember { mutableStateOf(s.filters) }
  LaunchedEffect(s.filters) {
    if (previousFilters != s.filters) list.scrollToItem(0)
    previousFilters = s.filters
  }
  Column(modifier, verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Text("Лента", Modifier.padding(start = 16.dp, top = 14.dp), fontSize = 28.sp, fontWeight = Bold)
    FilterBar(s.filters, s.options, onSearch, onApply)
    Hint(s.error, onRetry)
    if (s.showEmpty) Hint("Схваток пока нет", onRetry)
    LazyColumn(Modifier.weight(1f), state = list, contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
      verticalArrangement = Arrangement.spacedBy(12.dp)) {
      items(s.bouts, key = { it.id }) { b ->
        BoutCard(b, open, onVertical)
      }
      item {
        if (s.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        s.nextPage?.let { cursor ->
          LaunchedEffect(cursor) { loadMore() }
        }
      }
    }
  }
  VisibleScoreboards(list, s.bouts, observe)
}

@Composable
private fun VisibleScoreboards(list: LazyListState, bouts: List<Bout>, observe: suspend (String) -> Unit) {
  val visibleEvents by remember(list, bouts) {
    derivedStateOf {
      list.layoutInfo.visibleItemsInfo.mapNotNull { item ->
        bouts.getOrNull(item.index)?.takeIf { it.status != BoutStatus.Finished }?.eventId
      }.distinct()
    }
  }
  visibleEvents.forEach { event ->
    key(event) { ObserveScoreboard(observe, event) }
  }
}

@Composable
fun ObserveScoreboard(observe: suspend (String) -> Unit, event: String) {
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(owner, observe, event) {
    owner.lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) { observe(event) }
  }
}
