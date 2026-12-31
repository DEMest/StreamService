package ru.ligalive.android

import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.*
import dagger.hilt.android.AndroidEntryPoint
import ru.ligalive.android.ui.AuthViewModel
import ru.ligalive.android.ui.LigaRoot

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
  private val model by viewModels<AuthViewModel>()
  private var pip by mutableStateOf(false)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val bars = SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK)
    enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
    setContent { LigaRoot(model, pip) }
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    pip = isInPictureInPictureMode
  }
}
