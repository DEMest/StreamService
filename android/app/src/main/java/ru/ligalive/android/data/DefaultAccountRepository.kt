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
      sessions.save(personal)
      return requireNotNull(personal.account).toDomain()
    }
    return account.toDomain()
  }

  override suspend fun restore(): Account? = repositoryCall {
    if (!sessions.restore()) return@repositoryCall null
    viewer(sessions.authorized { api.me() })
  }

  override suspend fun login(email: String, password: String): Account = repositoryCall {
    val session = api.login(mapOf("login" to email.trim(), "password" to password))
    requireNotNull(session.account)
    sessions.save(session)
    viewer(session)
  }

  override suspend fun register(email: String, password: String, name: String) = repositoryCall {
    api.register(Registration(email.trim(), password, name.trim(), BuildConfig.CONSENT))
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
