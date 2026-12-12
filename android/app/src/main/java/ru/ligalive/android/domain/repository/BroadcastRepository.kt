package ru.ligalive.android.domain.repository

import ru.ligalive.android.domain.model.Broadcast

interface BroadcastRepository {
  suspend fun firstLive(): Broadcast?
}
