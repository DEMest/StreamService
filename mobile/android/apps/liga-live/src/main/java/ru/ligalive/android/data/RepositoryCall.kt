package ru.ligalive.android.data

import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import retrofit2.HttpException
import ru.ligalive.android.domain.Failure
import ru.ligalive.android.domain.RepositoryException

internal suspend fun <T> repositoryCall(block: suspend () -> T): T = try {
  withContext(Dispatchers.IO) { block() }
} catch (e: HttpException) {
  val failure = when (e.code()) {
    400 -> Failure.InvalidInput
    401 -> Failure.Unauthorized
    403 -> Failure.Forbidden
    429 -> Failure.RateLimited
    409 -> Failure.Conflict
    in 500..599 -> Failure.Unavailable
    else -> Failure.Unknown
  }
  throw RepositoryException(failure, e)
} catch (e: IllegalArgumentException) {
  throw RepositoryException(Failure.Unknown, e)
} catch (e: IOException) {
  throw RepositoryException(Failure.Offline, e)
}
