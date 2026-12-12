package ru.ligalive.android.data

import kotlinx.serialization.Serializable
import retrofit2.http.*
import ru.ligalive.android.domain.*

@Serializable data class Consent(val consentVersion: String, val consent: Boolean = true)
@Serializable data class Registration(
  val email: String, val password: String, val displayName: String,
  val consentVersion: String, val consent: Boolean = true
)
interface Api {
  @POST("v1/auth/login") suspend fun login(@Body credentials: Map<String, String>): Session
  @POST("v1/auth/register") suspend fun register(@Body body: Registration)
  @POST("v1/auth/refresh") suspend fun refresh(@Body body: Map<String, String>): Session
  @POST("v1/auth/logout") suspend fun logout(@Body body: Map<String, String>)
  @GET("v1/auth/me") suspend fun me(): Session
  @POST("v1/auth/context") suspend fun personal(@Body body: Map<String, String?>): Session
  @POST("v1/auth/consent") suspend fun accept(@Body body: Consent): Account
  @GET("v1/me") suspend fun profile(): Profile
  @GET("v1/public/bouts/filters") suspend fun options(): Options
  @GET("v1/public/bouts") suspend fun page(
    @Query("q") q: String?, @Query("sport") sports: List<String>,
    @Query("regionCode") regions: List<String>, @Query("birthYear") years: List<Int>,
    @Query("cursor") cursor: String?
  ): Page<Bout>
  @PUT("v1/public/events/{event}/bouts/{id}/like")
  suspend fun like(@Path("event") event: String, @Path("id") id: String): Like
  @DELETE("v1/public/events/{event}/bouts/{id}/like")
  suspend fun unlike(@Path("event") event: String, @Path("id") id: String): Like
  @GET("v1/public/events/{event}/scoreboard")
  suspend fun scoreboard(@Path("event") event: String, @Query("cursor") cursor: String?): Page<Score>
}
