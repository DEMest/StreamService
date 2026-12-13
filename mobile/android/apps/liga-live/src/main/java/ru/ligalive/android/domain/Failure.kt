package ru.ligalive.android.domain

enum class Failure { Unauthorized, Forbidden, Conflict, InvalidInput, Unavailable, Offline, Unknown }

class RepositoryException(val failure: Failure, cause: Throwable) : Exception(cause)
