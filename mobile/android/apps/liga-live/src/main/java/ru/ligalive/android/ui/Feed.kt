package ru.ligalive.android.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.ui.detail.clock
import ru.ligalive.android.ui.detail.winnerName

@Composable
internal fun Status(b: Bout) {
  val (text, color) = when (b.status) {
    BoutStatus.Live -> stringResource(R.string.live_badge) to Red
    BoutStatus.Finished -> stringResource(R.string.archive_badge) to Ink
    BoutStatus.Waiting -> stringResource(R.string.waiting_badge) to Field
  }
  Text(text, Modifier.background(color, CircleShape).padding(horizontal = Dimens.tight, vertical = Dimens.badgeVertical),
    fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontSize = LigaType.caption, fontWeight = Bold,
    color = if (color == Field) Ink else Panel)
}

@Composable
fun Badge(b: Bout, modifier: Modifier = Modifier) {
  Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
    Status(b)
    Text(b.title, fontSize = LigaType.label, color = Gray, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
private fun Corner(person: Athlete?, red: Boolean, large: Boolean, modifier: Modifier = Modifier) {
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Dimens.tiny)) {
    val ring = if (red) RedRing else BlueRing
    Box(Modifier.size(if (large) Dimens.largeAvatar else Dimens.avatar).clip(CircleShape).border(if (large) Dimens.ring else Dimens.activeStroke, ring, CircleShape),
      contentAlignment = Alignment.Center) {
      Text(person?.let { it.firstName.take(1) + it.lastName.take(1) } ?: "?", fontWeight = Extra)
      person?.photoUrl?.let { AsyncImage(media(it), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
    }
    Text(person?.lastName ?: stringResource(R.string.unknown_athlete), textAlign = TextAlign.Center, fontSize = LigaType.bodySmall, fontWeight = Bold,
      maxLines = 2, overflow = TextOverflow.Ellipsis)
    Text(person?.school.orEmpty(), color = Gray, fontSize = LigaType.caption, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
fun ScoreRow(b: Bout, modifier: Modifier = Modifier, large: Boolean = false) {
  Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Corner(b.redAthlete, true, large, Modifier.weight(1f))
    Column(Modifier.weight(1.15f), horizontalAlignment = Alignment.CenterHorizontally) {
      val score = if (b.status != BoutStatus.Waiting) stringResource(R.string.score, b.score.red, b.score.blue) else stringResource(R.string.empty_score)
      Text(score, fontSize = if (large) LigaType.display else LigaType.heading, fontWeight = Extra, maxLines = 1)
      if (large && b.status == BoutStatus.Finished) {
        val duration = b.archive?.durationMs?.clock()
        Text(listOfNotNull(stringResource(R.string.result), duration).joinToString(" · "), fontSize = LigaType.body)
        b.winnerName()?.let { Text(stringResource(R.string.winner, it), color = Blue, fontSize = LigaType.caption, textAlign = TextAlign.Center) }
      } else if (b.status == BoutStatus.Live) {
        b.period?.let { Text(stringResource(R.string.period, it), color = Blue, fontSize = LigaType.label) }
      } else Text(stringResource(if (b.status == BoutStatus.Finished) R.string.result else R.string.soon), color = Blue, fontSize = LigaType.label)
    }
    Corner(b.blueAthlete, false, large, Modifier.weight(1f))
  }
}

fun Bout.caption() = listOfNotNull(sport, weightClass, stage).joinToString(" · ")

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
  Row(modifier.fillMaxWidth().padding(horizontal = Dimens.large).height(Dimens.header),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
    Brand()
    IconButton({
      search = !search
      if (!search) input = ""
    }, Modifier.background(Field, CircleShape)) {
      Glyph("search", stringResource(R.string.search))
    }
  }
  if (options.filtersAvailable || filters.sports.isNotEmpty() || filters.regions.isNotEmpty() || filters.years.isNotEmpty()) {
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Dimens.large),
      horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
      FeedFilter.entries.forEach { filter ->
        val count = remember(filter, filters) { filter.selection(filters).size }
        FilterButton(stringResource(filter.label), count, { opened = filter })
      }
    }
  } else Text(stringResource(R.string.feed_filters_unavailable), fontSize = LigaType.caption, color = Gray)
  if (search) OutlinedTextField(input, { input = it.take(120) },
    Modifier.fillMaxWidth().padding(horizontal = Dimens.gutter), singleLine = true,
    placeholder = { Text(stringResource(R.string.search_hint)) })
  opened?.let { filter ->
    var selected by remember(filter) { mutableStateOf(filter.selection(filters)) }
    val values = remember(filter, options) { filter.values(options) }
    FilterSheet(stringResource(filter.heading), values, selected, { selected = it }, { opened = null }, {
      onApply(filter, selected)
      opened = null
    })
  }
}

@Composable
private fun FilterButton(label: String, count: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
  Row(modifier.height(Dimens.action).clip(CircleShape).background(if (count > 0) Ink else Field).clickable(onClick = onClick)
    .padding(horizontal = Dimens.medium), verticalAlignment = Alignment.CenterVertically) {
    Text(if (count > 0) stringResource(R.string.filter_count, label, count) else label, fontWeight = Bold, color = if (count > 0) Panel else Ink)
    Glyph("down", null, if (count > 0) Panel else Ink, Dimens.smallIcon)
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(
  title: String, values: List<String>, selected: Set<String>, onChange: (Set<String>) -> Unit,
  onDismiss: () -> Unit, onApply: () -> Unit, modifier: Modifier = Modifier
) {
  ModalBottomSheet(onDismissRequest = onDismiss, modifier = modifier) {
    Column(Modifier.padding(Dimens.large)) {
      Text(title, fontWeight = Bold, fontSize = LigaType.title)
      if (values.isEmpty()) Hint(stringResource(R.string.no_options))
      LazyColumn(Modifier.heightIn(max = Dimens.filterMaxHeight)) {
        itemsIndexed(values, key = { index, value -> "$index:$value" }) { _, value ->
          val checked = value in selected
          Row(Modifier.fillMaxWidth().clickable {
            onChange(if (checked) selected - value else selected + value)
          }.padding(vertical = Dimens.medium), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked, null)
            Text(value, Modifier.padding(start = Dimens.gutter))
          }
        }
      }
      TextButton({ onChange(emptySet()) }) { Text(stringResource(R.string.reset)) }
      Primary(stringResource(R.string.apply_filters), click = onApply)
    }
  }
}

@Composable
private fun BoutCard(bout: Bout, featured: Boolean, onOpen: (String) -> Unit, onVertical: (String) -> Unit, modifier: Modifier = Modifier) {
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
  }.fillMaxWidth().clip(LigaShapes.card).background(Panel)
    .border(Dimens.stroke, Outline, LigaShapes.card).clickable(enabled = !flipping) { onOpen(bout.id) }
    .padding(bottom = Dimens.medium), verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
    if (featured) Ticket(bout)
    else Badge(bout, Modifier.padding(start = Dimens.medium, end = Dimens.medium, top = Dimens.medium))
    ScoreRow(bout, Modifier.padding(horizontal = Dimens.small))
    if (!featured) Row(Modifier.fillMaxWidth().padding(horizontal = Dimens.medium),
      horizontalArrangement = Arrangement.spacedBy(Dimens.small), verticalAlignment = Alignment.CenterVertically) {
      Text(bout.caption(), Modifier.weight(1f), color = Gray, fontSize = LigaType.label)
      bout.venueNumber?.let {
        Text(stringResource(R.string.mat_title, it.toString()), fontWeight = Bold, fontSize = LigaType.label)
      }
      Glyph("arrow_right", null, Ink, Dimens.smallIcon)
    }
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
  Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Dimens.small),
    horizontalAlignment = Alignment.CenterHorizontally) {
    FilterBar(s.filters, s.options, onSearch, onApply)
    if (s.options.limited) Text(stringResource(R.string.feed_limited),
      Modifier.padding(horizontal = Dimens.large), fontSize = LigaType.caption, color = Gray)
    Hint(if (s.failure == UiFailure.Unknown) stringResource(R.string.feed_failed) else s.failure.message(), onRetry)
    if (s.showEmpty) Hint(stringResource(R.string.empty_feed), onRetry)
    LazyColumn(Modifier.weight(1f).widthIn(max = Dimens.contentMax), state = list, contentPadding = PaddingValues(horizontal = Dimens.gutter, vertical = Dimens.tiny),
      verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
      itemsIndexed(s.bouts, key = { _, b -> b.id }) { index, b ->
        BoutCard(b, index == 0, open, onVertical)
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
