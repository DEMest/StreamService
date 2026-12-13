package ru.ligalive.android.domain.model

data class Account(
  val needsConsent: Boolean, val consentVersion: String
)
