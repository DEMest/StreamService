package ru.ligalive.android.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.*
import androidx.navigation.compose.*
import androidx.navigation.navArgument
import androidx.navigation.NavType
import androidx.compose.runtime.saveable.rememberSaveable
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.domain.model.BoutStatus
import coil.compose.AsyncImage
import ru.ligalive.android.ui.broadcast.BroadcastScreen
import ru.ligalive.android.ui.detail.BoutDetailScreen

@Composable
fun LigaRoot(vm: LigaViewModel, pip: Boolean) = LigaTheme {
  val s by vm.ui.collectAsStateWithLifecycle()
  Surface(Modifier.fillMaxSize(), color = Ink) {
    when (s.stage) {
      Stage.Splash -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally) {
        Mark()
        Spacer(Modifier.height(20.dp))
        Text("Liga Live", fontSize = 40.sp, fontWeight = Extra)
      }
      Stage.Offline -> Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), verticalArrangement = Arrangement.Center) {
        Text("Лента", fontSize = 28.sp, fontWeight = Bold)
        Hint(s.error, vm::restore)
        TextButton(vm::logout) { Text("Выйти") }
      }
      Stage.Login, Stage.Consent -> Box(Modifier.safeDrawingPadding()) { Auth(s, vm::dismiss, vm::accept, vm::logout, vm::enter) }
      Stage.Home -> Home(s, vm, pip)
    }
  }
}

private const val BroadcastRoute = "broadcast?eventId={eventId}&mat={mat}"

@Composable
private fun Home(s: State, vm: LigaViewModel, pip: Boolean) {
  val nav = rememberNavController()
  val entry by nav.currentBackStackEntryAsState()
  val active = when (entry?.destination?.route) {
    BroadcastRoute -> 2
    "profile" -> 3
    else -> 0
  }
  var gridRequest by rememberSaveable { mutableIntStateOf(0) }
  fun openGrid(bout: Bout? = null) {
    vm.dismiss()
    if (nav.currentDestination?.route == BroadcastRoute) {
      gridRequest++
      return
    }
    val target = if (bout?.status == BoutStatus.Live) {
      "broadcast?eventId=${android.net.Uri.encode(bout.eventId)}&mat=${bout.venueNumber ?: -1}"
    } else "broadcast"
    nav.navigate(target) { popUpTo("feed") }
  }
  var fullscreen by remember { mutableStateOf(false) }
  val hidden = fullscreen || pip
  LaunchedEffect(vm) { vm.feed() }
  Column(if (hidden) Modifier.fillMaxSize() else Modifier.fillMaxSize().safeDrawingPadding()) {
    NavHost(nav, "feed", Modifier.weight(1f)) {
      composable("feed") { Feed(s, vm) { nav.navigate("bout/$it") } }
      composable("bout/{id}") { route ->
        val id = route.arguments?.getString("id")
        val row = s.bouts.find { it.id == id }
        val current = s.currentLive?.takeIf { it.id == id && (row == null || it.revision >= row.revision) } ?: row
        val bout = rememberPipSource(pip, current)
        if (bout != null) {
          ObserveScoreboard(vm, bout.eventId)
          BoutDetailScreen(bout, hidden, s.busy, s.error, { fullscreen = it },
            onMultiview = { openGrid(bout) },
            onBack = { nav.popBackStack() }, onLike = { vm.like(bout) },
            onLive = { live ->
              vm.openLive(live)
              nav.navigate("bout/${live.id}") { popUpTo("feed") }
            })
        } else if (!s.busy) Hint("Схватка недоступна") { nav.popBackStack() }
      }
      composable(BroadcastRoute, arguments = listOf(
        navArgument("eventId") { type = NavType.StringType; nullable = true; defaultValue = null },
        navArgument("mat") { type = NavType.IntType; defaultValue = -1 }
      )) {
        BroadcastScreen(hidden, pip, gridRequest, { fullscreen = it }, { bout ->
          vm.openLive(bout)
          nav.navigate("bout/${bout.id}")
        })
      }
      composable("profile") {
        LaunchedEffect(vm) { vm.profile() }
        ProfileScreen(s, vm::profile, vm::logout)
      }
    }
    if (!hidden) HomeTabs(active, { i ->
      if (i == 2) openGrid() else {
        vm.dismiss()
        if (i == 0) {
          if (entry?.destination?.route == "feed") vm.feed() else nav.popBackStack("feed", false)
        } else if (i != active) nav.navigate("profile") { popUpTo("feed") }
      }
    })
  }
}

@Composable
private fun ProfileScreen(s: State, retry: () -> Unit, logout: () -> Unit, modifier: Modifier = Modifier) {
  Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
    Text("Профиль", fontSize = 28.sp, fontWeight = Bold)
    if (s.busy) LinearProgressIndicator()
    Hint(s.error, retry)
    s.profile?.let {
      it.avatarUrl?.let { path -> AsyncImage(media(path), null, Modifier.size(72.dp).clip(CircleShape)) }
      Text(it.displayName, fontSize = 22.sp)
      Text(it.email, color = Gray)
    }
    Primary("Выйти", !s.busy, logout)
  }
}

@Composable
private fun HomeTabs(selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
  Row(modifier.fillMaxWidth().background(Panel).height(64.dp)) {
    val labels = listOf("Лента", "Карта", "Эфир", "Профиль")
    listOf("feed", "map", "live", "person").forEachIndexed { i, icon ->
      val active = i == selected
      Column(Modifier.weight(1f).fillMaxHeight().clickable(enabled = i != 1) {
        onSelect(i)
      }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Box(Modifier.size(48.dp, 32.dp).background(if (active) Gold else Color.Transparent, CircleShape),
          contentAlignment = Alignment.Center) { Glyph(icon, null, if (active) Ink else Color.White) }
        Text(labels[i], fontSize = 11.sp, color = if (active) Gold else Gray)
      }
    }
  }
}


// При смене данных в фоне мини-плеер должен сохранить исходный HLS и область кадра.
@Composable
internal fun <T> rememberPipSource(pip: Boolean, current: T): T {
  val source = remember(pip) { current }
  return if (pip) source else current
}
