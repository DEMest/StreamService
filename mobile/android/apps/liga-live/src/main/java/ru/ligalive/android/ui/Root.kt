package ru.ligalive.android.ui

import android.content.pm.ActivityInfo
import androidx.activity.compose.LocalActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.*
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.compose.*
import coil.compose.AsyncImage
import ru.ligalive.android.MainActivity
import ru.ligalive.android.R
import ru.ligalive.android.domain.model.Bout
import ru.ligalive.android.ui.broadcast.*
import ru.ligalive.android.ui.detail.BoutDetailScreen

@Composable
fun LigaRoot(vm: AuthViewModel, pip: Boolean) = LigaTheme {
  val s by vm.ui.collectAsStateWithLifecycle()
  Surface(Modifier.fillMaxSize(), color = Panel, contentColor = Ink) {
    when (s.stage) {
      Stage.Splash -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally) {
        Brand()
      }
      Stage.Offline -> Column(Modifier.fillMaxSize().safeDrawingPadding().padding(Dimens.screen), verticalArrangement = Arrangement.Center) {
        Text(stringResource(R.string.feed), fontSize = LigaType.heading, fontWeight = Bold)
        Hint(s.failure.message(), vm::restore)
        TextButton(vm::logout) { Text(stringResource(R.string.logout)) }
      }
      Stage.Login, Stage.Consent -> Box(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.Center) {
        Auth(s, vm::dismiss, vm::accept, vm::logout, vm::enter, vm::verify, vm::continueLogin,
          Modifier.widthIn(max = Dimens.dockMax))
      }
      Stage.Home -> Home(s, vm::logout, vm::expire, pip)
    }
  }
}

private const val BroadcastRoute = "broadcast"

@Composable
private fun Home(
  auth: AuthUiState, logout: () -> Unit, expire: () -> Unit, pip: Boolean,
  vm: FeedViewModel = hiltViewModel(), profile: ProfileViewModel = hiltViewModel(),
  broadcast: BroadcastViewModel = hiltViewModel(), following: LibraryViewModel = hiltViewModel()
) {
  val s by vm.ui.collectAsStateWithLifecycle()
  val account by profile.ui.collectAsStateWithLifecycle()
  val libraryFailure by following.failure.collectAsStateWithLifecycle()
  fun clearSession() {
    following.clear()
    vm.clear()
    profile.clear()
    broadcast.clear()
  }
  LaunchedEffect(s.failure, account.failure, libraryFailure) {
    if (UiFailure.SessionExpired in listOf(s.failure, account.failure, libraryFailure)) {
      clearSession()
      expire()
    }
  }
  val nav = rememberNavController()
  val entry by nav.currentBackStackEntryAsState()
  val active = when (entry?.destination?.route) {
    "feed", "vertical/{id}" -> 1
    "bout/{id}" -> when (nav.previousBackStackEntry?.destination?.route) {
      "feed" -> 1
      BroadcastRoute -> 2
      else -> 0
    }
    BroadcastRoute -> 2
    "profile" -> 3
    else -> 0
  }
  val current by broadcast.ui.collectAsStateWithLifecycle()
  val live = rememberPipSource(pip, current)
  val route = entry?.destination?.route
  val owner = LocalLifecycleOwner.current
  val browsing = route == "feed" || route == "catalog" || route == "tournament/{id}"
  LaunchedEffect(owner, auth.viewer) {
    owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { following.observe(auth.viewer) }
  }
  val watching = route == BroadcastRoute || (browsing && live.session != 0)
  LaunchedEffect(owner, broadcast, watching, live.session) {
    if (watching) owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { broadcast.observe() }
  }
  val mini = live.returnMat?.takeIf { browsing }
  val grid = rememberLazyGridState()
  val players = rememberBroadcastPlayers(live, grid, showGrid = route == BroadcastRoute && !live.expanded,
    active = route == BroadcastRoute || mini != null)
  fun openGrid(bout: Bout? = null) {
    vm.dismiss()
    if (route == BroadcastRoute) {
      broadcast.grid()
      return
    }
    val tournament = nav.previousBackStackEntry?.destination?.route == "tournament/{id}"
    if (tournament && bout != null) broadcast.selectEvent(bout.eventId, bout.venueNumber, false)
    else broadcast.select(bout)
    nav.navigate(BroadcastRoute) {
      if (tournament && bout != null) popUpTo("tournament/{id}") else popUpTo("catalog")
    }
  }
  var fullscreen by remember { mutableStateOf(false) }
  val activity = LocalActivity.current as? MainActivity
  val alert = activity?.liveAlert
  LaunchedEffect(alert) {
    if (alert != null) {
      activity.consumeAlert()
      if (alert.first == auth.viewer) {
        fullscreen = false
        broadcast.selectEvent(alert.second, null, false)
        nav.navigate(BroadcastRoute) { popUpTo("catalog") }
      }
    }
  }
  FullscreenWindow(fullscreen, pip)
  val hidden = fullscreen || pip
  val vertical = route == "vertical/{id}"

  Column(if (hidden) Modifier.fillMaxSize() else Modifier.fillMaxSize().safeDrawingPadding()) {
    NavHost(nav, "catalog", Modifier.weight(1f)) {
      @Composable fun tournament(id: String?) {
        TournamentScreen(id, { nav.popBackStack() },
          open = { nav.navigate("tournament/${android.net.Uri.encode(it)}") },
          watch = { number ->
            broadcast.selectEvent(id, number, number != null)
            nav.navigate(BroadcastRoute)
          },
          bout = {
            vm.openLive(it)
            nav.navigate("bout/${it.id}")
          },
          expire = { clearSession(); expire() }, following = following)
      }
      composable("catalog") { tournament(null) }
      composable("tournament/{id}") { tournament(it.arguments?.getString("id")) }
      composable("feed",
        exitTransition = { if (targetState.destination.route == "vertical/{id}") ExitTransition.None else null },
        popEnterTransition = { if (initialState.destination.route == "vertical/{id}") EnterTransition.None else null }
      ) {
        LaunchedEffect(vm) { if (s.bouts.isEmpty() && !s.busy) vm.feed() }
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
              nav.navigate("bout/${live.id}") { popUpTo("bout/{id}") { inclusive = true } }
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
        when {
          i == 0 -> nav.popBackStack("catalog", false)
          i == 1 && route == "feed" -> vm.feed()
          i == 1 && i == active -> nav.popBackStack("feed", false)
          i != active -> nav.navigate(if (i == 1) "feed" else "profile") { popUpTo("catalog") }
        }
      }
    })
  }
}

@Composable
private fun ProfileScreen(s: ProfileUiState, retry: () -> Unit, logout: () -> Unit, modifier: Modifier = Modifier) {
  Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Dimens.large),
    verticalArrangement = Arrangement.spacedBy(Dimens.gutter), horizontalAlignment = Alignment.CenterHorizontally) {
    Brand(Modifier.align(Alignment.Start))
    Text(stringResource(R.string.profile), Modifier.align(Alignment.Start), fontSize = LigaType.heading,
      fontWeight = Extra, letterSpacing = LigaType.headingTracking)
    if (s.busy) LinearProgressIndicator()
    Hint(s.failure.message(), retry)
    s.profile?.let { profile ->
      Column(Modifier.widthIn(max = Dimens.dockMax).fillMaxWidth().background(Field, LigaShapes.video)
        .padding(Dimens.screen), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
        Box(Modifier.size(Dimens.profileAvatar).clip(CircleShape).background(Ice), contentAlignment = Alignment.Center) {
          Text(profile.displayName.take(1).uppercase(), fontSize = LigaType.authTitle, fontWeight = Extra)
          profile.avatarUrl?.let { AsyncImage(media(it), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        }
        Text(profile.displayName, fontSize = LigaType.title, fontWeight = Extra)
        Text(profile.email, color = Gray)
      }
    }
    Box(Modifier.widthIn(max = Dimens.dockMax)) { Primary(stringResource(R.string.logout), !s.busy, logout) }
  }
}

@Composable
private fun HomeTabs(selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
  Box(modifier.fillMaxWidth().padding(horizontal = Dimens.gutter, vertical = Dimens.small),
    contentAlignment = Alignment.Center) {
    Row(Modifier.widthIn(max = Dimens.dockMax).fillMaxWidth().height(Dimens.tabsHeight).selectableGroup()
      .shadow(Dimens.small, CircleShape).background(Ink, CircleShape).padding(Dimens.small)) {
      val labels = listOf(R.string.afisha, R.string.feed, R.string.broadcast, R.string.profile)
      listOf("calendar", "feed", "live", "person").forEachIndexed { i, icon ->
        val active = i == selected
        val weight by animateFloatAsState(if (active) 2.08f else 1f, label = "tabWidth")
        val label = stringResource(labels[i])
        Row(Modifier.weight(weight).fillMaxHeight().clip(CircleShape)
          .background(if (active) Panel else Color.Transparent)
          .selectable(active, role = Role.Tab) { onSelect(i) }, horizontalArrangement = Arrangement.Center,
          verticalAlignment = Alignment.CenterVertically) {
          Glyph(icon, if (active) null else label, if (active) Ink else Panel)
          if (active) Text(label, Modifier.padding(start = Dimens.small), color = Ink, fontWeight = Bold,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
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


@Composable
private fun FullscreenWindow(fullscreen: Boolean, pip: Boolean) {
  val activity = LocalActivity.current ?: return
  if (!fullscreen) return
  val bars = remember(activity) { WindowCompat.getInsetsController(activity.window, activity.window.decorView) }
  DisposableEffect(activity) {
    val orientation = activity.requestedOrientation
    val behavior = bars.systemBarsBehavior
    activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    onDispose {
      bars.show(WindowInsetsCompat.Type.systemBars())
      bars.systemBarsBehavior = behavior
      activity.requestedOrientation = orientation
    }
  }
  LaunchedEffect(pip) { if (!pip) bars.hide(WindowInsetsCompat.Type.systemBars()) }
}
