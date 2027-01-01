package ru.ligalive.android.data.dto

import kotlinx.serialization.Serializable

@Serializable
data class AccountDto(
  val needsConsent: Boolean, val consentVersion: String, val needsContextSelection: Boolean, val id: String
)

@Serializable
data class SessionDto(
  val account: AccountDto? = null, val orgId: String? = null,
  val accessToken: String? = null, val refreshToken: String? = null,
  val challengeId: String? = null, val clientKey: String? = null, val maskedEmail: String? = null,
  val recoveryCodes: List<String> = emptyList()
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
