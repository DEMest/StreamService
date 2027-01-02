package ru.ligalive.android.domain.model

data class Profile(val displayName: String, val email: String, val avatarUrl: String? = null, val publicId: String? = null)
