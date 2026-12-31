package ru.ligalive.android.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.foundation.*
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.compose.*
import coil.compose.AsyncImage
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.ui.broadcast.*
import ru.ligalive.android.ui.detail.BoutDetailScreen

@Composable
fun LigaRoot(vm: AuthViewModel, pip: Boolean) = LigaTheme {
  val s by vm.ui.collectAsStateWithLifecycle()
  Surface(Modifier.fillMaxSize(), color = Ink) {
    when (s.stage) {
      Stage.Splash -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally) {
        Mark()
        Spacer(Modifier.height(Dimens.large))
        Text(stringResource(R.string.app_name), fontSize = LigaType.display, fontWeight = Extra)
      }
      Stage.Offline -> Column(Modifier.fillMaxSize().safeDrawingPadding().padding(Dimens.screen), verticalArrangement = Arrangement.Center) {
        Text(stringResource(R.string.feed), fontSize = LigaType.heading, fontWeight = Bold)
        Hint(s.failure.message(), vm::restore)
        TextButton(vm::logout) { Text(stringResource(R.string.logout)) }
      }
      Stage.Login, Stage.Consent -> Box(Modifier.safeDrawingPadding()) { Auth(s, vm::dismiss, vm::accept, vm::logout, vm::enter, vm::verify, vm::continueLogin) }
      Stage.Home -> Home(s, vm::logout, vm::expire, pip)
    }
  }
}

private const val BroadcastRoute = "broadcast"

@Composable
private fun Home(
  auth: AuthUiState, logout: () -> Unit, expire: () -> Unit, pip: Boolean,
  vm: FeedViewModel = hiltViewModel(), profile: ProfileViewModel = hiltViewModel(),
  broadcast: BroadcastViewModel = hiltViewModel()
) {
  val s by vm.ui.collectAsStateWithLifecycle()
  val account by profile.ui.collectAsStateWithLifecycle()
  fun clearSession() {
    vm.clear()
    profile.clear()
    broadcast.clear()
  }
  LaunchedEffect(s.failure, account.failure) {
    if (s.failure == UiFailure.SessionExpired || account.failure == UiFailure.SessionExpired) {
      clearSession()
      expire()
    }
  }
  val nav = rememberNavController()
  val entry by nav.currentBackStackEntryAsState()
  val active = when (entry?.destination?.route) {
    BroadcastRoute -> 2
    "profile" -> 3
    else -> 0
  }
  val current by broadcast.ui.collectAsStateWithLifecycle()
  val live = rememberPipSource(pip, current)
  val route = entry?.destination?.route
  val owner = LocalLifecycleOwner.current
  val watching = route == BroadcastRoute || (route == "feed" && live.session != 0)
  LaunchedEffect(owner, broadcast, watching, live.session) {
    if (watching) owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { broadcast.observe() }
  }
  val mini = live.returnMat?.takeIf { route == "feed" }
  val grid = rememberLazyGridState()
  val players = rememberBroadcastPlayers(live, grid, showGrid = route == BroadcastRoute && !live.expanded,
    active = route == BroadcastRoute || mini != null)
  fun openGrid(bout: Bout? = null) {
    vm.dismiss()
    if (route == BroadcastRoute) {
      broadcast.grid()
      return
    }
    broadcast.select(bout)
    nav.navigate(BroadcastRoute) { popUpTo("feed") }
  }
  var fullscreen by remember { mutableStateOf(false) }
  val hidden = fullscreen || pip
  val vertical = route == "vertical/{id}"
  LaunchedEffect(vm) { vm.feed() }
  Column(if (hidden) Modifier.fillMaxSize() else Modifier.fillMaxSize().safeDrawingPadding()) {
    NavHost(nav, "feed", Modifier.weight(1f)) {
      composable("feed",
        exitTransition = { if (targetState.destination.route == "vertical/{id}") ExitTransition.None else null },
        popEnterTransition = { if (initialState.destination.route == "vertical/{id}") EnterTransition.None else null }
      ) {
        Feed(
          s, vm::search, vm::applyFilter,
          onRetry = { vm.feed() }, onMore = { vm.feed(more = true) },
          onVertical = { nav.navigate("vertical/$it") }, open = { nav.navigate("bout/$it") },
          observe = vm::observe
        )
      }
      composable("vertical/{id}", enterTransition = { EnterTransition.None },
        exitTransition = { ExitTransition.None }) { destination ->
        val id = destination.arguments?.getString("id")
        val bout = s.bouts.find { it.id == id }
        if (bout != null) ObserveScoreboard(vm::observe, bout.eventId)
        VerticalLive(bout) { nav.popBackStack() }
      }
      composable("bout/{id}") { route ->
        val id = route.arguments?.getString("id")
        val bout = rememberPipSource(pip, s.detail(id))
        if (bout != null) {
          ObserveScoreboard(vm::observe, bout.eventId)
          BoutDetailScreen(bout, hidden, s.busy, s.failure.message(), { fullscreen = it },
            onMultiview = { openGrid(bout) },
            onBack = { nav.popBackStack() }, onLike = { vm.like(bout) },
            onLive = { live ->
              vm.openLive(live)
              nav.navigate("bout/${live.id}") { popUpTo("feed") }
            })
        } else if (!s.busy) Hint(stringResource(R.string.bout_unavailable)) { nav.popBackStack() }
      }
      composable(BroadcastRoute) {
        BroadcastScreen(live, broadcast, grid, players, hidden, { fullscreen = it }, { bout ->
          vm.openLive(bout)
          nav.navigate("bout/${bout.id}")
        })
      }
      composable("profile") {
        LaunchedEffect(profile) { profile.refresh() }
        ProfileScreen(account.copy(busy = account.busy || auth.busy, failure = auth.failure ?: account.failure),
          profile::refresh, { clearSession(); logout() })
      }
    }
    if (!hidden && mini != null) ReturnToLive(mini, players[mini.number]) {
      broadcast.open(mini.number)
      nav.navigate(BroadcastRoute) { launchSingleTop = true }
    }
    if (!hidden && !vertical) HomeTabs(active, { i ->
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
private fun ProfileScreen(s: ProfileUiState, retry: () -> Unit, logout: () -> Unit, modifier: Modifier = Modifier) {
  Column(modifier.fillMaxSize().padding(Dimens.screen), verticalArrangement = Arrangement.spacedBy(Dimens.gutter)) {
    Text(stringResource(R.string.profile), fontSize = LigaType.heading, fontWeight = Bold)
    if (s.busy) LinearProgressIndicator()
    Hint(s.failure.message(), retry)
    s.profile?.let {
      it.avatarUrl?.let { path -> AsyncImage(media(path), null, Modifier.size(Dimens.profileAvatar).clip(CircleShape)) }
      Text(it.displayName, fontSize = LigaType.title)
      Text(it.email, color = Gray)
    }
    Primary(stringResource(R.string.logout), !s.busy, logout)
  }
}

@Composable
private fun HomeTabs(selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
  Row(modifier.fillMaxWidth().background(Panel).height(Dimens.tabsHeight)) {
    val labels = listOf(R.string.feed, R.string.map, R.string.broadcast, R.string.profile)
    listOf("feed", "map", "live", "person").forEachIndexed { i, icon ->
      val active = i == selected
      Column(Modifier.weight(1f).fillMaxHeight().clickable(enabled = i != 1) {
        onSelect(i)
      }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Box(Modifier.size(Dimens.buttonHeight, Dimens.smallControl).background(if (active) Gold else Color.Transparent, CircleShape),
          contentAlignment = Alignment.Center) { Glyph(icon, null, if (active) Ink else Color.White) }
        Text(stringResource(labels[i]), fontSize = LigaType.caption, color = if (active) Gold else Gray)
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
