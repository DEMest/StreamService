package ru.ligalive.android.data

import javax.inject.Inject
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
    val session = api.login(mapOf("login" to email, "password" to password))
    if (session.challengeId != null) {
      EmailChallenge(session.challengeId, requireNotNull(session.clientKey), requireNotNull(session.maskedEmail))
    } else open(session)
  }

  override suspend fun verify(challenge: EmailChallenge, code: String): Account = repositoryCall {
    open(api.verify(mapOf("challengeId" to challenge.id, "clientKey" to challenge.clientKey, "code" to code)))
  }

  private suspend fun open(session: SessionDto): Account {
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

  override suspend fun profile() = repositoryCall {
    sessions.authorized { api.profile() }.toDomain()
  }
}
