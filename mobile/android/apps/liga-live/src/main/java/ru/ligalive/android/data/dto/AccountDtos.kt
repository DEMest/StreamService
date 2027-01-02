package ru.ligalive.android.data.dto

import kotlinx.serialization.Serializable

@Serializable
data class AccountDto(
  val needsConsent: Boolean, val consentVersion: String, val needsContextSelection: Boolean, val id: String,
  val technical: Boolean = false
)

@Serializable
data class SessionDto(
  val account: AccountDto? = null, val orgId: String? = null,
  val accessToken: String? = null, val refreshToken: String? = null,
  val challengeId: String? = null, val clientKey: String? = null, val maskedEmail: String? = null,
  val recoveryCodes: List<String> = emptyList(),
  val canTrust: Boolean = false, val deviceToken: String? = null, val resendAt: String? = null,
  val emailLoginRequired: Boolean = false
)

@Serializable
class LoginCode(val challengeId: String, val clientKey: String, val code: String, val trust: Boolean)

@Serializable
class RecoveryCodes(val recoveryCodes: List<String>)

@Serializable
class RecoveryGrant(val grant: String)

@Serializable
class DeviceList(val devices: List<LoginDevice>)

@Serializable
class LoginDevice(
  val id: String, val clientLabel: String, val lastSeenAt: String, val current: Boolean,
  val active: Boolean, val trustedUntil: String? = null, val detailsPending: Boolean = false
)

@Serializable
data class ProfileDto(val displayName: String, val email: String, val avatarUrl: String? = null, val publicId: String? = null)

@Serializable
data class Consent(val consentVersion: String, val consent: Boolean = true)
@Serializable
data class Registration(
  val email: String, val password: String, val displayName: String,
  val consentVersion: String, val consent: Boolean = true
)
