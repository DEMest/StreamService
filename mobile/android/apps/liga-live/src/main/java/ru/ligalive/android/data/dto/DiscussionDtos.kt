package ru.ligalive.android.data.dto

import kotlinx.serialization.Serializable

@Serializable
data class CommentDto(val id: String, val author: String, val text: String, val createdAt: String, val mine: Boolean)

@Serializable
internal data class ChatDto(val id: String, val nickname: String, val content: String, val createdAt: String)
