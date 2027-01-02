package ru.ligalive.android.data

import android.content.Context
import android.util.Base64
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties.*
import androidx.datastore.preferences.core.Preferences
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

  internal data class StoredRefresh(val token: String, val requestId: String)

  // Доверие переживает выход, но секрет отправляем только для выбранного адреса и API.
  private fun device(email: String): Preferences.Key<ByteArray> {
    val digest = java.security.MessageDigest.getInstance("SHA-256")
      .digest(email.trim().lowercase().encodeToByteArray())
    return byteArrayPreferencesKey("device:" + ru.ligalive.android.BuildConfig.API +
      Base64.encodeToString(digest, Base64.NO_WRAP))
  }

  internal suspend fun trusted(email: String) = read(device(email))?.token
  internal suspend fun trust(email: String, token: String) = save(token, device(email))
  internal suspend fun forget(email: String) { store.edit { it.remove(device(email)) } }

  internal suspend fun read(field: Preferences.Key<ByteArray> = this.field): StoredRefresh? {
    val data = store.data.first()[field] ?: return null
    if (!validEnvelope(data)) {
      store.edit { it.remove(field) }
      return null
    }
    return try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, data, 0, 12))
      val token = cipher.doFinal(data, 12, data.size - 12).decodeToString()
      // Зашифрованная запись со случайным IV стабильна до атомарной замены.
      // Одного JWT недостаточно, чтобы повторить запрос с тем же идентификатором.
      val digest = java.security.MessageDigest.getInstance("SHA-256").digest(data)
      val flags = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
      StoredRefresh(token, Base64.encodeToString(digest, flags))
    } catch (_: java.security.GeneralSecurityException) {
      store.edit { it.remove(field) }
      null
    }
  }

  suspend fun save(value: String, field: Preferences.Key<ByteArray> = this.field) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key)
    store.edit { it[field] = cipher.iv + cipher.doFinal(value.encodeToByteArray()) }
  }

  suspend fun clear() { store.edit { it.remove(field) } }
}
