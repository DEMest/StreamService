package ru.ligalive.android

import java.net.URI
import java.net.URLDecoder

private const val SITE = "https://liga-live.ru"
private val local = Regex("[A-Za-z0-9_-]{1,128}")
private val slug = Regex("[a-z0-9][a-z0-9_-]{0,127}")
private val external = Regex("uww:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}:[a-z0-9][a-z0-9_-]{0,179}|historical:[A-F0-9]{32}:[0-9]{4}")

internal sealed interface SiteLink {
  val url: String

  data class Event(val id: String) : SiteLink {
    override val url get() = "$SITE/events/" + id.replace(":", "%3A")
  }

  data class Live(val id: String, val mat: Int?) : SiteLink {
    override val url get() = "$SITE/events/$id/multiview" + (mat?.let { "?venueNumber=$it" } ?: "")
  }

  data class Fight(val event: String, val id: String) : SiteLink {
    override val url get() = "$SITE/events/$event?boutId=$id"
  }

  data class Stream(val org: String, val stream: String) : SiteLink {
    override val url get() = "$SITE/watch/$org/$stream"
  }
}

internal fun siteUri(value: String): URI? = runCatching { URI(value) }.getOrNull()?.takeIf {
  it.scheme == "https" && it.rawAuthority == "liga-live.ru" && it.rawPath.startsWith("/")
}

internal fun siteLink(value: String): SiteLink? {
  val uri = siteUri(value) ?: return null
  if (uri.rawFragment != null || value.length > 2048) return null
  val path = uri.rawPath.removePrefix("/").removeSuffix("/").split('/')
  if (path.size !in 2..3) return null
  val params = mutableMapOf<String, String>()
  for (part in uri.rawQuery?.split('&').orEmpty()) {
    val name = part.substringBefore('=')
    if (name.startsWith("utm_")) continue
    if (name !in setOf("boutId", "tab", "venueNumber") || name in params) return null
    params[name] = part.substringAfter('=', "")
  }
  if (path.first() == "watch" && path.size == 3 && params.isEmpty() &&
    slug.matches(path[1]) && slug.matches(path[2]) && path[2] != "archive") {
    return SiteLink.Stream(path[1], path[2])
  }
  if (path.first() != "events") return null
  val event = URLDecoder.decode(path[1], "UTF-8")
  if (!local.matches(event)) {
    return if (path.size == 2 && external.matches(event)) SiteLink.Event(event) else null
  }
  if (path.size == 3 && path[2] != "multiview") return null
  params["boutId"]?.let {
    return if (path.size == 2 && local.matches(it)) SiteLink.Fight(event, it) else null
  }
  if (path.size == 3 || params["tab"] == "broadcasts") {
    val mat = params["venueNumber"]?.let { it.toIntOrNull()?.takeIf { n -> n > 0 } ?: return null }
    return SiteLink.Live(event, mat)
  }
  return SiteLink.Event(event)
}

internal fun preferredBrowser(defaultPackage: String?, browsers: Set<String>): String? =
  defaultPackage?.takeIf { it in browsers }
