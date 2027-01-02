package ru.ligalive.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.media.ThumbnailUtils
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import coil.compose.AsyncImage
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.size.Scale
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.*
import ru.ligalive.android.R

internal suspend fun prepareAvatar(context: Context, uri: Uri): ByteArray = withContext(Dispatchers.IO) {
  require(uri.scheme == "content")
  val request = ImageRequest.Builder(context).data(uri).allowHardware(false)
    .memoryCachePolicy(CachePolicy.DISABLED).diskCachePolicy(CachePolicy.DISABLED)
    .size(640, 640).scale(Scale.FIT).build()
  val image = (context.imageLoader.execute(request).drawable as? BitmapDrawable)?.bitmap
    ?: error("Invalid photo")
  val square = ThumbnailUtils.extractThumbnail(image, 320, 320)
  ByteArrayOutputStream().use { out ->
    check(square.compress(Bitmap.CompressFormat.JPEG, 92, out))
    out.toByteArray()
  }
}

@Composable
internal fun ProfileScreen(
  s: ProfileUiState, retry: () -> Unit, rename: (String) -> Unit, setAvatar: (ByteArray?) -> Unit,
  logout: () -> Unit, devices: () -> Unit, security: () -> Unit, modifier: Modifier = Modifier
) {
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  var preview by remember { mutableStateOf<ByteArray?>(null) }
  var preparing by remember { mutableStateOf(false) }
  var invalid by remember { mutableStateOf(false) }
  var removing by remember { mutableStateOf(false) }
  val picker = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
    if (uri != null) scope.launch {
      preparing = true
      invalid = false
      try {
        preview = prepareAvatar(context, uri)
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        invalid = true
      } finally {
        preparing = false
      }
    }
  }
  val busy = s.busy || preparing
  val profile = s.profile
  var editing by remember(profile?.displayName) { mutableStateOf(false) }
  if (editing && profile != null) {
    var name by remember { mutableStateOf(profile.displayName) }
    AlertDialog(onDismissRequest = { if (!busy) editing = false },
      title = { Text(stringResource(R.string.edit_name)) },
      text = {
        Column {
          OutlinedTextField(name, { if (it.length <= 80) name = it }, singleLine = true,
            enabled = !busy, label = { Text(stringResource(R.string.name)) },
            supportingText = { Text(stringResource(R.string.chat_name_hint)) })
          Hint(s.failure.message())
        }
      },
      confirmButton = {
        TextButton({ rename(name) }, enabled = !busy && validProfileName(name) && name.trim() != profile.displayName) {
          Text(stringResource(R.string.profile_save), color = if (busy) Gray else LocalContentColor.current)
        }
      },
      dismissButton = { TextButton({ editing = false }, enabled = !busy) { Text(stringResource(R.string.profile_cancel)) } })
  }
  if (preview != null || removing) {
    fun dismiss() { preview = null; removing = false }
    AlertDialog(onDismissRequest = { dismiss() },
      title = { Text(stringResource(if (removing) R.string.remove_photo_question else R.string.profile_photo)) },
      text = {
        preview?.let { photo ->
          Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            AsyncImage(photo, null, Modifier.size(Dimens.profileAvatar * 2).clip(CircleShape))
          }
        }
      },
      confirmButton = {
        TextButton({ setAvatar(preview); dismiss() }, enabled = !busy) {
          Text(stringResource(if (removing) R.string.remove_photo else R.string.profile_save),
            color = if (removing) Red else Blue)
        }
      },
      dismissButton = { TextButton({ dismiss() }) { Text(stringResource(R.string.profile_cancel)) } })
  }

  Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Dimens.large),
    horizontalAlignment = Alignment.CenterHorizontally) {
    Column(Modifier.widthIn(max = Dimens.dockMax).fillMaxWidth(),
      verticalArrangement = Arrangement.spacedBy(Dimens.gutter)) {
      Brand()
      Text(stringResource(R.string.profile), fontSize = LigaType.heading, fontWeight = Extra,
        letterSpacing = LigaType.headingTracking)
      if (busy) LinearProgressIndicator(Modifier.fillMaxWidth(), color = Blue)
      Hint(s.failure.message(), retry)
      if (invalid) Hint(stringResource(R.string.invalid_photo))
      if (profile != null) {
        Column(Modifier.fillMaxWidth().background(Field, LigaShapes.video).padding(Dimens.large),
          horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Dimens.small)) {
          Box(Modifier.size(Dimens.profileAvatar).clip(CircleShape).background(Ice), contentAlignment = Alignment.Center) {
            Text(profile.displayName.take(1).uppercase(), fontSize = LigaType.authTitle, fontWeight = Extra)
            s.photo?.let { AsyncImage(it, stringResource(R.string.profile_photo), Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
          }
          Text(profile.displayName, fontSize = LigaType.title, fontWeight = Extra, textAlign = TextAlign.Center)
          Text(profile.email, color = Gray, textAlign = TextAlign.Center)
          profile.publicId?.let { id ->
            var copied by remember(id) { mutableStateOf(false) }
            LaunchedEffect(copied) { if (copied) { delay(2500); copied = false } }
            TextButton({
              context.getSystemService(ClipboardManager::class.java)?.let {
                it.setPrimaryClip(ClipData.newPlainText("Liga Live ID", id))
                copied = true
              }
            }) {
              Text(stringResource(if (copied) R.string.profile_copied else R.string.profile_number,
                id.chunked(3).joinToString(" ")), color = Blue)
            }
          }
          Primary(stringResource(R.string.edit_name), !busy) { editing = true }
          OutlinedButton({ picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) },
            Modifier.fillMaxWidth(), enabled = !busy) {
            Text(stringResource(if (profile.avatarUrl == null) R.string.add_photo else R.string.replace_photo))
          }
          if (profile.avatarUrl != null) TextButton({ removing = true }, enabled = !busy) {
            Text(stringResource(R.string.remove_photo), color = Red)
          }
        }
      }
      TextButton(security, Modifier.fillMaxWidth(), enabled = !busy && s.profile != null) {
        Text(stringResource(R.string.security))
      }
      TextButton(devices, Modifier.fillMaxWidth(), enabled = !busy) {
        Text(stringResource(R.string.devices))
      }
      var confirming by remember { mutableStateOf(false) }
      if (confirming) LogoutDialog({ confirming = false }, logout)
      TextButton({ confirming = true }, Modifier.fillMaxWidth(), enabled = !busy) {
        Text(stringResource(R.string.logout), color = Gray)
      }
    }
  }
}

@Composable
internal fun LogoutDialog(dismiss: () -> Unit, logout: () -> Unit) {
  AlertDialog(onDismissRequest = dismiss,
    title = { Text(stringResource(R.string.confirm_logout)) },
    text = { Text(stringResource(R.string.logout_hint)) },
    confirmButton = {
      TextButton({ dismiss(); logout() }) { Text(stringResource(R.string.logout_here), color = Red) }
    },
    dismissButton = { TextButton(dismiss) { Text(stringResource(R.string.profile_cancel)) } })
}
