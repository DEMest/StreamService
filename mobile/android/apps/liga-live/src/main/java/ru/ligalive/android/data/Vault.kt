package ru.ligalive.android.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties.*
import androidx.datastore.preferences.core.byteArrayPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.preferencesDataStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.first
import java.security.KeyStore
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import javax.inject.Inject
import javax.inject.Singleton

private val Context.sessionStore by preferencesDataStore("session")

// IV (12 байт), непустой токен и тег GCM (16 байт).
internal fun validEnvelope(data: ByteArray) = data.size > 12 + 16

@Singleton class Vault @Inject constructor(@ApplicationContext context: Context) {
  private val store = context.sessionStore
  private val field = byteArrayPreferencesKey("refresh:" + ru.ligalive.android.BuildConfig.API)
  private val key by lazy {
    val alias = "liga.session"
    val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    keys.getKey(alias, null) as? SecretKey ?: KeyGenerator.getInstance(KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(KeyGenParameterSpec.Builder(alias, PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
        .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE).build())
      generateKey()
    }
  }

  suspend fun read(): String? {
    val data = store.data.first()[field] ?: return null
    if (!validEnvelope(data)) {
      clear()
      return null
    }
    return try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, data, 0, 12))
      cipher.doFinal(data, 12, data.size - 12).decodeToString()
    } catch (_: java.security.GeneralSecurityException) {
      clear()
      null
    }
  }

  suspend fun save(value: String) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key)
    store.edit { it[field] = cipher.iv + cipher.doFinal(value.encodeToByteArray()) }
  }

  suspend fun clear() { store.edit { it.remove(field) } }
}
