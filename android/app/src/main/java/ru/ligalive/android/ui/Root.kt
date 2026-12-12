package ru.ligalive.android.ui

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

import androidx.navigation.compose.*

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
      Stage.Login, Stage.Consent -> Box(Modifier.safeDrawingPadding()) { Auth(s, vm) }
      Stage.Home -> Home(s, vm, pip)
    }
  }
}

@Composable
private fun Home(s: State, vm: LigaViewModel, pip: Boolean) {
  val nav = rememberNavController()
  val entry by nav.currentBackStackEntryAsState()
  val profile = entry?.destination?.route == "profile"
  var fullscreen by remember { mutableStateOf(false) }
  val hidden = fullscreen || pip
  LaunchedEffect(Unit) { vm.feed() }
  Column(if (hidden) Modifier.fillMaxSize() else Modifier.fillMaxSize().safeDrawingPadding()) {
    NavHost(nav, "feed", Modifier.weight(1f)) {
      composable("feed") { Feed(s, vm) { nav.navigate("bout/$it") } }
      composable("bout/{id}") { route ->
        val bout = s.bouts.find { it.id == route.arguments?.getString("id") }
        if (bout != null) {
          Detail(bout, vm, s, hidden, { fullscreen = it }, { nav.popBackStack() })
        } else if (!s.busy) Hint("Схватка недоступна") { nav.popBackStack() }
      }
      composable("profile") {
        LaunchedEffect(Unit) { vm.profile() }
        Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
          Text("Профиль", fontSize = 28.sp, fontWeight = Bold)
          if (s.busy) LinearProgressIndicator()
          Hint(s.error, vm::profile)
          s.profile?.let {
            it.avatarUrl?.let { path -> AsyncImage(media(path), null, Modifier.size(72.dp).clip(CircleShape)) }
            Text(it.displayName, fontSize = 22.sp)
            Text(it.email, color = Gray)
          }
          Primary("Выйти", !s.busy, vm::logout)
        }
      }
    }
    if (!hidden) Row(Modifier.fillMaxWidth().background(Panel).height(64.dp)) {
      val labels = listOf("Лента", "Карта", "Эфир", "Профиль")
      listOf("feed", "map", "live", "person").forEachIndexed { i, icon ->
        val active = i == if (profile) 3 else 0
        Column(Modifier.weight(1f).fillMaxHeight().clickable(enabled = i == 0 || i == 3) {
          vm.dismiss()
          if (i == 0) {
            if (entry?.destination?.route == "feed") vm.feed() else nav.popBackStack("feed", false)
          } else if (!profile) nav.navigate("profile") { popUpTo("feed") }
        }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
          Box(Modifier.size(48.dp, 32.dp).background(if (active) Gold else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center) { Glyph(icon, null, if (active) Ink else Color.White) }
          Text(labels[i], fontSize = 11.sp, color = if (active) Gold else Gray)
        }
      }
    }
  }
}
