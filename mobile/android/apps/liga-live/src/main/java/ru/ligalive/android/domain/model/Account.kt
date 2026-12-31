package ru.ligalive.android.domain.model

sealed interface LoginResult

class EmailChallenge(val id: String, val clientKey: String, val maskedEmail: String) : LoginResult

data class Account(
  val needsConsent: Boolean, val consentVersion: String, val recoveryCodes: List<String> = emptyList(),
  val id: String = ""
) : LoginResult
