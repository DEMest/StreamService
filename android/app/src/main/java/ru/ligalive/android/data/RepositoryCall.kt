package ru.ligalive.android.data

import java.io.IOException
import retrofit2.HttpException
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException

internal suspend fun <T> repositoryCall(block: suspend () -> T): T = try {
  block()
} catch (e: HttpException) {
  val failure = when (e.code()) {
    400 -> Failure.InvalidInput
    401 -> Failure.Unauthorized
    403 -> Failure.Forbidden
    409 -> Failure.Conflict
    503 -> Failure.Unavailable
    else -> Failure.Unknown
  }
  throw RepositoryException(failure, e)
} catch (e: IOException) {
  throw RepositoryException(Failure.Offline, e)
}
