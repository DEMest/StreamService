package ru.ligalive.android.domain

enum class Failure { Unauthorized, Confirmation, RateLimited, Forbidden, Conflict, InvalidInput, Unavailable, Offline, Unknown }

class RepositoryException(val failure: Failure, cause: Throwable) : Exception(cause)
