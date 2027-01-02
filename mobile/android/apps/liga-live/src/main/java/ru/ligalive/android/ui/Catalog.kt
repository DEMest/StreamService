package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Tournament

private val dateFormat = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.forLanguageTag("ru"))
@Composable
internal fun Tournament.dates(): String {
  if (start == null) return stringResource(R.string.catalog_dates_pending)
  return listOfNotNull(start, end).distinct().joinToString(" – ") {
    runCatching { LocalDate.parse(it).format(dateFormat) }.getOrDefault(it)
  }
}

@Composable
private fun periods() = linkedMapOf("" to stringResource(R.string.catalog_all),
  "today" to stringResource(R.string.catalog_today),
  "now" to stringResource(R.string.catalog_now),
  "upcoming" to stringResource(R.string.catalog_upcoming),
  "past" to stringResource(R.string.catalog_past),
  "month" to stringResource(R.string.catalog_month))

@Composable
internal fun Chips(options: Map<String, String>, selected: String, choose: (String) -> Unit) {
  Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup(),
    horizontalArrangement = Arrangement.spacedBy(Dimens.compact)) {
    options.forEach { (value, label) ->
      val active = value == selected
      Text(label, Modifier.clip(CircleShape).background(if (active) Ink else Field)
        .selectable(active, role = Role.Tab) { choose(value) }.padding(horizontal = Dimens.section, vertical = Dimens.medium),
        color = if (active) Panel else Ink, fontSize = LigaType.bodySmall, fontWeight = Bold)
    }
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Filters(initial: Map<String, String>, close: () -> Unit, apply: (Map<String, String>) -> Unit) {
  var values by rememberSaveable { mutableStateOf(initial) }
  fun set(key: String, value: String) {
    values = if (value.isBlank()) values - key else values + (key to value)
  }
  var date by remember { mutableStateOf<String?>(null) }
  val invalid = (values["from"] ?: "") > (values["to"] ?: "9999")
  ModalBottomSheet(onDismissRequest = close, containerColor = Panel) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(Dimens.gutter),
      verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(stringResource(R.string.catalog_filters), fontSize = LigaType.title, fontWeight = Extra)
        TextButton({ values = emptyMap() }) { Text(stringResource(R.string.reset)) }
      }
      Chips(mapOf("" to stringResource(R.string.catalog_featured),
        "date" to stringResource(R.string.catalog_date),
        "recent" to stringResource(R.string.catalog_recent)),
        values["sort"].orEmpty()) { set("sort", it) }
      Row(horizontalArrangement = Arrangement.spacedBy(Dimens.small)) {
        for ((key, label) in mapOf("from" to stringResource(R.string.catalog_from), "to" to stringResource(R.string.catalog_to))) {
          OutlinedButton({ date = key }, Modifier.weight(1f)) { Text(values[key] ?: label) }
        }
      }
      if (invalid) Text(stringResource(R.string.catalog_invalid), color = Red)
      for ((key, label) in mapOf("sport" to stringResource(R.string.catalog_sport),
        "city" to stringResource(R.string.catalog_city),
        "country" to stringResource(R.string.catalog_country),
        "ageGroup" to stringResource(R.string.catalog_age))) {
        OutlinedTextField(values[key].orEmpty(), { set(key, it.take(when (key) {
          "country" -> 80
          "ageGroup" -> 50
          else -> 100
        })) }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(label) })
      }
      Primary(stringResource(R.string.apply_filters), !invalid) { apply(values.mapValues { it.value.trim() }) }
    }
  }
  date?.let { key ->
    val picker = rememberDatePickerState(values[key]?.let { LocalDate.parse(it).toEpochDay() * 86400000L })
    DatePickerDialog(onDismissRequest = { date = null }, confirmButton = {
      TextButton({
        set(key, picker.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString() }.orEmpty())
        date = null
      }) { Text(stringResource(R.string.catalog_done)) }
    }, dismissButton = { TextButton({ set(key, ""); date = null }) { Text(stringResource(R.string.reset)) } }) {
      DatePicker(picker)
    }
  }
}

@Composable
private fun CatalogCard(event: Tournament, saved: Boolean, busy: Boolean, save: () -> Unit, open: () -> Unit) {
  Column(Modifier.fillMaxWidth().clip(LigaShapes.card).border(Dimens.stroke, Outline, LigaShapes.card)
    .clickable(onClick = open)) {
    var clipped by remember(event.title) { mutableStateOf(false) }
    Ticket(event.title, event.sport, event.dates(), onOverflow = { clipped = it }) {
      val status = when (event.marker) {
        "broadcasting" -> "● LIVE"
        "live" -> stringResource(R.string.catalog_live)
        "finished" -> stringResource(R.string.catalog_finished)
        else -> stringResource(R.string.catalog_soon)
      }
      Text(status, Modifier.background(Ink, CircleShape).padding(Dimens.small, Dimens.tiny),
        color = Panel, fontSize = LigaType.label, fontWeight = Bold)
    }
    Row(Modifier.padding(start = Dimens.medium), verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f).padding(vertical = Dimens.small), verticalArrangement = Arrangement.spacedBy(Dimens.tiny)) {
        if (clipped) Text(event.title, fontWeight = Extra, fontSize = LigaType.bodyLarge)
        Text(listOfNotNull(event.location.ifBlank { null }, stringResource(R.string.catalog_broadcasts, event.live).takeIf { event.live > 0 },
          stringResource(R.string.catalog_recordings, event.recordings).takeIf { event.recordings > 0 }).joinToString("   /   ")
          .ifBlank { stringResource(R.string.catalog_location) }, color = Gray, fontSize = LigaType.bodySmall)
      }
      Bookmark(saved, busy, save)
    }
  }
}

@Composable
internal fun TournamentScreen(
  id: String?, back: () -> Unit, open: (String) -> Unit, watch: (Int?) -> Unit,
  bout: (Bout) -> Unit, expire: () -> Unit,
  following: LibraryViewModel, vm: TournamentViewModel = hiltViewModel()
) {
  val state by vm.ui.collectAsStateWithLifecycle()
  val library by following.library.collectAsStateWithLifecycle()
  val busy by following.busy.collectAsStateWithLifecycle()
  val error by following.failure.collectAsStateWithLifecycle()
  var tab by rememberSaveable { mutableStateOf("") }
  var query by rememberSaveable { mutableStateOf("") }
  var period by rememberSaveable { mutableStateOf("") }
  var media by rememberSaveable { mutableStateOf("") }
  var filters by rememberSaveable { mutableStateOf<Map<String, String>>(emptyMap()) }
  var sheet by rememberSaveable { mutableStateOf(false) }
  var section by rememberSaveable { mutableStateOf("") }
  var mat by rememberSaveable { mutableStateOf<Int?>(null) }
  var category by rememberSaveable { mutableStateOf<String?>(null) }
  val params = buildMap {
    putAll(filters)
    if (period.isNotEmpty()) put("period", period)
    if (media.isNotEmpty()) put(media, "1")
    if (query.isNotBlank()) put("q", query.trim())
  }
  val selection = Selection(section, mat, category)
  val list = androidx.compose.runtime.key(tab) { rememberLazyListState() }
  val owner = LocalLifecycleOwner.current
  LaunchedEffect(state.failure) { if (state.failure == UiFailure.SessionExpired) expire() }
  LaunchedEffect(owner, params, selection, tab) {
    if (tab.isNotEmpty()) return@LaunchedEffect
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
      vm.observe(id, params, selection)
    }
  }
  if (sheet) Filters(filters, { sheet = false }) {
    filters = it
    if ("from" in it || "to" in it) period = ""
    sheet = false
  }
  BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
    val columns = if (id == null && tab.isEmpty() && maxWidth >= Dimens.wideLayout &&
      state.events.size > 1) 2 else 1
    LazyColumn(Modifier.widthIn(max = if (columns == 2) Dimens.catalogWide else Dimens.contentMax).fillMaxSize(), state = list,
      contentPadding = PaddingValues(Dimens.gutter, Dimens.small),
      verticalArrangement = Arrangement.spacedBy(Dimens.medium)) {
      if (error != null) item {
        Hint(if (error == UiFailure.Unknown) stringResource(R.string.library_failed) else error.message(), following::retry)
      }
      if (id == null) {
        item {
          Row(Modifier.fillMaxWidth().heightIn(min = Dimens.header), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween) {
            Brand()
            if (tab.isEmpty()) TextButton({ sheet = true }) {
              Text(if (filters.isEmpty()) stringResource(R.string.catalog_filters)
                else stringResource(R.string.catalog_filter_count, filters.size))
            }
          }
          Chips(mapOf("" to stringResource(R.string.afisha), "saved" to stringResource(R.string.favorites),
            "subscriptions" to stringResource(R.string.subscriptions)), tab) { tab = it }
        }
        if (tab.isNotEmpty()) {
          if (tab == "saved" && library.localOnly) item {
            Text(stringResource(R.string.favorites_local), color = Gray, fontSize = LigaType.bodySmall)
          }
          libraryItems(tab == "saved", library, busy, following, open)
          return@LazyColumn
        }
        item {
          OutlinedTextField(query, { query = it.take(100) }, Modifier.fillMaxWidth(),
            shape = CircleShape, singleLine = true, leadingIcon = { Glyph("search", null) },
            placeholder = { Text(stringResource(R.string.catalog_search), fontSize = LigaType.bodySmall,
              maxLines = 1, overflow = TextOverflow.Ellipsis) },
            trailingIcon = { if (query.isNotEmpty()) TextButton({ query = "" }) { Text(stringResource(R.string.catalog_clear)) } })
        }
        item { Chips(periods(), period) { period = it; filters = filters - "from" - "to" } }
        item {
          Chips(mapOf(
            "" to stringResource(R.string.catalog_events),
            "broadcast" to stringResource(R.string.catalog_on_air),
            "recordings" to stringResource(R.string.catalog_recorded)
          ), media) { media = it }
        }
        if (state.partial) item { Hint(stringResource(R.string.catalog_partial)) }
        items(state.events.chunked(columns), key = { it.first().id }) { events ->
          Row(horizontalArrangement = Arrangement.spacedBy(Dimens.gutter)) {
            events.forEach { event ->
              key(event.id) {
                Box(Modifier.weight(1f)) {
                  CatalogCard(event, library.favorites.any { it.id == event.id }, busy,
                    { following.favorite(event.saved()) }) { open(event.id) }
                }
              }
            }
            if (events.size < columns) Spacer(Modifier.weight(1f))
          }
        }
      } else {
        item { TextButton(back) { Glyph("back", null); Text(stringResource(R.string.afisha)) } }
        state.detail?.let { event ->
          tournamentDetails(event, state.rows, selection, { section = it.section; mat = it.mat; category = it.category },
            watch, bout) { TournamentActions(event, library, busy, following) }
        }
      }
      item {
        when {
          state.loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
          state.failure != null -> Hint(state.failure.message()) { vm.request(state.cursor != null) }
          state.cursor != null -> Primary(stringResource(R.string.catalog_more)) { vm.request(true) }
          id == null && state.events.isEmpty() -> Hint(stringResource(R.string.catalog_empty)) {
            filters = emptyMap(); query = ""; period = ""; media = ""; vm.request(false)
          }
          id != null && state.rows.isEmpty() -> Hint(when (section.ifEmpty { state.detail?.sections?.firstOrNull().orEmpty() }) {
            "schedule" -> stringResource(R.string.catalog_no_schedule)
            "recordings" -> stringResource(R.string.catalog_no_recordings)
            "" -> stringResource(R.string.catalog_no_program)
            else -> stringResource(R.string.catalog_no_data)
          })
        }
      }
    }
  }
}
