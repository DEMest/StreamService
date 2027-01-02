package ru.ligalive.android.data

import javax.inject.Inject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import ru.ligalive.android.data.dto.*
import ru.ligalive.android.domain.model.*
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.BuildConfig

class DefaultAccountRepository @Inject constructor(
  private val api: Api, private val sessions: SessionManager
) : AccountRepository {
  private suspend fun viewer(session: SessionDto): Account {
    val account = requireNotNull(session.account)
    if (!account.needsConsent && (account.needsContextSelection || session.orgId != null)) {
      val personal = sessions.authorized { api.personal(mapOf("orgId" to null)) }
      sessions.save(personal, contextChange = true)
      return requireNotNull(personal.account).toDomain()
    }
    return account.toDomain()
  }

  override suspend fun restore(): Account? = repositoryCall {
    if (!sessions.restore()) return@repositoryCall null
    viewer(sessions.authorized { api.me() })
  }

  override suspend fun login(email: String, password: String): LoginResult = repositoryCall {
    val credentials = mutableMapOf("login" to email, "password" to password)
    sessions.vault.trusted(email)?.let { credentials["deviceToken"] = it }
    val session = api.login(credentials)
    if (session.challengeId != null) {
      sessions.vault.forget(email)
      EmailChallenge(session.challengeId, requireNotNull(session.clientKey), requireNotNull(session.maskedEmail),
        session.canTrust, email, session.resendAt)
    } else open(session)
  }

  override suspend fun verify(challenge: EmailChallenge, code: String, trust: Boolean): Account = repositoryCall {
    val trusted = trust && challenge.canTrust
    val session = api.verify(LoginCode(challenge.id, challenge.clientKey, code, trusted))
    if (trusted) session.deviceToken?.let { sessions.vault.trust(challenge.email, it) }
    open(session)
  }

  internal suspend fun open(session: SessionDto): Account {
    requireNotNull(session.account)
    sessions.save(session)
    return viewer(session).copy(recoveryCodes = session.recoveryCodes)
  }

  override suspend fun register(email: String, password: String, name: String) = repositoryCall {
    api.register(Registration(email, password, name, BuildConfig.CONSENT))
  }

  override suspend fun accept(version: String): Account = repositoryCall {
    sessions.authorized { api.accept(Consent(version)) }
    viewer(sessions.authorized { api.me() })
  }

  override suspend fun logout() = repositoryCall { sessions.logout() }

  override suspend fun rename(name: String) = repositoryCall {
    sessions.authorized { api.rename(mapOf("displayName" to name.trim())) }.toDomain()
  }

  override suspend fun avatar() = repositoryCall {
    sessions.authorized { api.avatar() }.use { it.bytes() }
  }

  override suspend fun setAvatar(jpeg: ByteArray?) = repositoryCall {
    sessions.authorized {
      if (jpeg == null) api.deleteAvatar() else {
        val file = jpeg.toRequestBody("image/jpeg".toMediaType())
        api.uploadAvatar(MultipartBody.Part.createFormData("file", "avatar.jpg", file))
      }
    }
  }

  override suspend fun profile() = repositoryCall {
    sessions.authorized { api.profile() }.toDomain()
  }
}
