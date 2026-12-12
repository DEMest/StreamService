package ru.ligalive.android.ui
import androidx.lifecycle.repeatOnLifecycle

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.*
import coil.compose.AsyncImage
import ru.ligalive.android.*
import ru.ligalive.android.domain.*

import androidx.compose.foundation.lazy.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.layout.ContentScale
import kotlinx.coroutines.delay

@Composable
fun Badge(b: Bout) {
  val (text, color) = when (b.status) {
    "live" -> "●  LIVE" to Red
    "finished" -> "АРХИВ" to Color(0xFF2E323C)
    else -> "●  ОЖИДАНИЕ" to Green
  }
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(text, Modifier.background(color, CircleShape).padding(horizontal = 10.dp, vertical = 5.dp),
      fontSize = 11.sp, color = if (color == Green) Ink else Color.White)
    Text(b.title, fontSize = 12.sp, color = Gray, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}

@Composable
private fun Corner(person: Athlete?, red: Boolean, large: Boolean, modifier: Modifier) {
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
fun ScoreRow(b: Bout, large: Boolean = false) {
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Corner(b.redAthlete, true, large, Modifier.weight(1f))
    Column(Modifier.weight(1.15f), horizontalAlignment = Alignment.CenterHorizontally) {
      val score = if (b.status in listOf("live", "finished")) "${b.redScore} : ${b.blueScore}" else "– : –"
      Text(score, fontSize = if (large) 40.sp else 28.sp, fontWeight = Extra, maxLines = 1)
      if (b.status != "live") Text(if (b.status == "finished") "итог" else "скоро", color = Gold, fontSize = 12.sp)
    }
    Corner(b.blueAthlete, false, large, Modifier.weight(1f))
  }
}

fun Bout.caption() = listOfNotNull(sport, weightClass).joinToString(" · ")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterBar(s: State, vm: LigaViewModel) {
  var opened by remember { mutableIntStateOf(-1) }
  val filters = s.filters
  var input by remember { mutableStateOf(filters.q) }
  var search by remember { mutableStateOf(input.isNotEmpty()) }
  val names = listOf("Спорт", "Регион", "Возраст")
  val sets = listOf(filters.sports, filters.regions, filters.years.map(Int::toString).toSet())
  var selected by remember { mutableStateOf(emptySet<String>()) }
  LaunchedEffect(input) {
    if (input != filters.q) {
      delay(350)
      vm.feed(vm.ui.value.filters.copy(q = input))
    }
  }
  Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    IconButton({ search = !search; if (!search) input = "" }, Modifier.background(Field, CircleShape)) {
      Glyph("search", "Поиск")
    }
    names.forEachIndexed { index, name ->
      Row(Modifier.height(48.dp).clip(CircleShape).background(Panel).clickable {
        selected = sets[index]
        opened = index
      }.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        val n = sets[index].size
        Text(if (n > 0) "$name · $n" else name, color = if (n > 0) Gold else Color.White)
        Glyph("down", null)
      }
    }
  }
  if (search) OutlinedTextField(input, { input = it.take(120) },
    Modifier.fillMaxWidth().padding(horizontal = 16.dp), singleLine = true,
    placeholder = { Text("Спортсмен, турнир или клуб") })
  if (opened >= 0) ModalBottomSheet(onDismissRequest = { opened = -1 }) {
    val index = opened.coerceAtLeast(0)
    val options = listOf(s.options.sports, s.options.regionCodes, s.options.birthYears.map(Int::toString))[index]
    Column(Modifier.padding(20.dp)) {
      Text(if (index == 2) "Год рождения" else names[index], fontWeight = Bold, fontSize = 22.sp)
      if (options.isEmpty()) Hint("Нет доступных значений")
      LazyColumn(Modifier.heightIn(max = 340.dp)) {
        items(options) { value ->
          Row(Modifier.fillMaxWidth().clickable {
            selected = if (value in selected) selected - value else selected + value
          }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(value in selected, null)
            Text(value, Modifier.padding(start = 16.dp))
          }
        }
      }
      TextButton({ selected = emptySet() }) { Text("Сбросить") }
      Primary("Применить") {
        vm.feed(when (index) {
          0 -> filters.copy(sports = selected)
          1 -> filters.copy(regions = selected)
          else -> filters.copy(years = selected.map(String::toInt).toSet())
        })
        opened = -1
      }
    }
  }
}

@Composable
fun Feed(s: State, vm: LigaViewModel, open: (String) -> Unit) {
  val list = rememberLazyListState()
  LaunchedEffect(s.filters) { list.scrollToItem(0) }
  Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Text("Лента", Modifier.padding(start = 16.dp, top = 14.dp), fontSize = 28.sp, fontWeight = Bold)
    FilterBar(s, vm)
    Hint(s.error) { vm.feed() }
    if (s.bouts.isEmpty() && !s.busy && s.error == null) Hint("Схваток пока нет") { vm.feed() }
    LazyColumn(Modifier.weight(1f), state = list, contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
      verticalArrangement = Arrangement.spacedBy(12.dp)) {
      items(s.bouts, key = { it.id }) { b ->
        Column(Modifier.fillMaxWidth().heightIn(min = 184.dp).clip(RoundedCornerShape(16.dp))
          .background(Panel).clickable { open(b.id) }.padding(12.dp),
          verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
          Badge(b)
          ScoreRow(b)
          Text(b.caption(), color = Gray, fontSize = 12.sp)
        }
      }
      item {
        if (s.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (!s.busy && s.cursor != null && s.error == null) {
          LaunchedEffect(s.cursor) { vm.feed(more = true) }
        }
      }
    }
    val visibleEvents by remember(s.bouts) {
      derivedStateOf {
        list.layoutInfo.visibleItemsInfo.mapNotNull { item ->
          s.bouts.getOrNull(item.index)?.takeIf { it.status != "finished" }?.eventId
        }.distinct()
      }
    }
    visibleEvents.forEach { event ->
      key(event) { ObserveScoreboard(vm, event) }
    }
  }
}

@Composable
fun ObserveScoreboard(vm: LigaViewModel, event: String) {
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(owner, event) {
    owner.lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) { vm.observe(event) }
  }
}
