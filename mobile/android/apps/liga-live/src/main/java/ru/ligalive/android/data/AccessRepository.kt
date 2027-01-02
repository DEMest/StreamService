package ru.ligalive.android.data

import javax.inject.Inject
import ru.ligalive.android.data.dto.SessionDto
import ru.ligalive.android.domain.model.EmailChallenge

internal fun SessionDto.challenge(previous: EmailChallenge? = null) =
  EmailChallenge(requireNotNull(challengeId), previous?.clientKey.orEmpty(), requireNotNull(maskedEmail),
    previous?.canTrust == true, previous?.email.orEmpty(), resendAt)

internal enum class ProfileAccess { Technical, PasswordOnly, Protected }

internal fun SessionDto.profileAccess(): ProfileAccess {
  val viewer = requireNotNull(account)
  return when {
    viewer.technical || viewer.needsConsent -> ProfileAccess.Technical
    emailLoginRequired -> ProfileAccess.Protected
    else -> ProfileAccess.PasswordOnly
  }
}

class AccessRepository @Inject constructor(
  private val api: Api, private val sessions: SessionManager, private val accounts: DefaultAccountRepository
) {
  val confirmation get() = sessions.confirmation

  suspend fun verifyEmail(token: String, password: String) = repositoryCall {
    accounts.open(api.verifyEmail(mapOf("token" to token, "password" to password)))
  }

  suspend fun forgot(email: String) = repositoryCall { api.forgot(mapOf("email" to email.trim())) }

  suspend fun reset(token: String, password: String) = repositoryCall {
    api.reset(mapOf("token" to token, "password" to password))
  }

  suspend fun resendLogin(previous: EmailChallenge) = repositoryCall {
    api.resend(mapOf("challengeId" to previous.id, "clientKey" to previous.clientKey)).challenge(previous)
  }

  internal suspend fun profileAccess() = repositoryCall {
    sessions.authorized { api.me() }.profileAccess()
  }

  suspend fun beginChange(password: String, purpose: String) = repositoryCall {
    sessions.authorized { api.beginChange(mapOf("password" to password, "purpose" to purpose)) }.challenge()
  }

  suspend fun resendChange(id: String, purpose: String) = repositoryCall {
    sessions.authorized { api.resendChange(mapOf("challengeId" to id, "purpose" to purpose)) }.challenge()
  }

  suspend fun changeEmail(id: String, code: String) = repositoryCall {
    sessions.authorized { api.changeEmail(mapOf("challengeId" to id, "code" to code)) }.grant
  }

  suspend fun rotateCodes(id: String, code: String) = repositoryCall {
    sessions.authorized { api.rotateCodes(mapOf("challengeId" to id, "code" to code)) }.recoveryCodes
  }

  suspend fun forgetTrust(email: String) = sessions.vault.forget(email)

  suspend fun recover(email: String, password: String, backup: String) = repositoryCall {
    api.recover(mapOf("email" to email.trim(), "password" to password, "recoveryCode" to backup.trim())).grant
  }

  suspend fun address(grant: String, email: String) = repositoryCall {
    api.address(mapOf("grant" to grant, "email" to email.trim())).challenge()
  }

  suspend fun resendAddress(grant: String, id: String) = repositoryCall {
    api.resendAddress(mapOf("grant" to grant, "challengeId" to id)).challenge()
  }

  suspend fun confirmAddress(grant: String, id: String, code: String) = repositoryCall {
    api.confirmAddress(mapOf("grant" to grant, "challengeId" to id, "code" to code))
  }

  suspend fun recheck(id: String? = null) = repositoryCall {
    sessions.withRefresh { token ->
      val input = mapOf("refreshToken" to token)
      if (id == null) api.recheck(input).challenge()
      else api.resendCheck(input + ("challengeId" to id)).challenge()
    }
  }

  suspend fun resume(id: String, code: String) = repositoryCall {
    sessions.withRefresh { token ->
      api.resume(mapOf("refreshToken" to token, "challengeId" to id, "code" to code))
      sessions.confirmation.value = false
    }
  }

  suspend fun devices() = repositoryCall { sessions.authorized { api.devices() }.devices }

  suspend fun revoke(id: String?) = repositoryCall {
    sessions.authorized { if (id == null) api.revokeOthers() else api.revoke(mapOf("id" to id)) }
  }

  suspend fun forget() = repositoryCall {
    val email = sessions.authorized { api.profile() }.email
    sessions.authorized { api.forget() }
    sessions.vault.forget(email)
  }

  suspend fun renew(id: String? = null) = repositoryCall {
    sessions.authorized {
      if (id == null) api.renew() else api.resendDevice(mapOf("challengeId" to id))
    }.challenge()
  }

  suspend fun confirmDevice(id: String, code: String) = repositoryCall {
    val email = sessions.authorized { api.profile() }.email
    val session = sessions.authorized { api.confirmDevice(mapOf("challengeId" to id, "code" to code)) }
    sessions.vault.trust(email, requireNotNull(session.deviceToken))
  }
}
