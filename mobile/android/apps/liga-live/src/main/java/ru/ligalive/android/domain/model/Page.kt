package ru.ligalive.android.domain.model

data class Page<T>(val items: List<T>, val nextCursor: String? = null)
