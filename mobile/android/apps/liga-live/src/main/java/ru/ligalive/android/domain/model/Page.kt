package ru.ligalive.android.domain.model

data class FeedPage(val page: Page<Bout>, val localOptions: Options? = null)

data class Page<T>(val items: List<T>, val nextCursor: String? = null)
