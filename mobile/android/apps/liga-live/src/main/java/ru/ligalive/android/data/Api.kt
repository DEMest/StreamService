package ru.ligalive.android.data

import retrofit2.http.*
import ru.ligalive.android.data.dto.*

interface Api {
  @GET("v1/public/events/{event}/bouts/{bout}/comments?limit=30")
  suspend fun comments(@Path("event") event: String, @Path("bout") bout: String,
    @Query("cursor") cursor: String?): PageDto<CommentDto>
  @POST("v1/public/events/{event}/bouts/{bout}/comments")
  suspend fun comment(@Path("event") event: String, @Path("bout") bout: String,
    @Body body: Map<String, String>): CommentDto
  @DELETE("v1/public/events/{event}/bouts/{bout}/comments/{id}")
  suspend fun deleteComment(@Path("event") event: String, @Path("bout") bout: String, @Path("id") id: String)

  @GET("v1/me/event-subscriptions?limit=100")
  suspend fun subscriptions(@Query("cursor") cursor: String?): PageDto<SubscriptionEventDto>
  @PUT("v1/public/events/{event}/subscription")
  suspend fun subscribe(@Path("event") event: String): SubscriptionDto
  @DELETE("v1/public/events/{event}/subscription")
  suspend fun unsubscribe(@Path("event") event: String): SubscriptionDto

  @GET("v1/public/events?catalog=world&limit=16")
  suspend fun catalog(@QueryMap filters: Map<String, String>, @Query("cursor") cursor: String?): CatalogPageDto
  @GET("v1/public/events/{event}?catalog=world")
  suspend fun tournament(@Path("event") event: String): TournamentDto
  @GET("v1/public/events/{event}/protocol")
  suspend fun protocol(@Path("event") event: String, @Query("part") part: String,
    @Query("category") category: String?): ProtocolDto
  @GET("v1/public/events/{event}/bouts?limit=24")
  suspend fun section(@Path("event") event: String, @Query("section") section: String,
    @Query("venueNumber") mat: Int?, @Query("cursor") cursor: String?): PageDto<BoutDto>

  @GET("v1/public/events?mode=live&limit=1")
  suspend fun liveEvents(): PageDto<EventIdDto>
  @GET("v1/public/events/{event}")
  suspend fun event(@Path("event") event: String): LiveEventDto
  @GET("v1/public/events/{event}/bouts?limit=100")
  suspend fun eventBouts(@Path("event") event: String, @Query("cursor") cursor: String?): PageDto<BoutDto>

  @POST("v1/auth/sign-in/start") suspend fun login(@Body credentials: Map<String, String>): SessionDto
  @POST("v1/auth/sign-in/verify") suspend fun verify(@Body body: Map<String, String>): SessionDto
  @POST("v1/auth/register") suspend fun register(@Body body: Registration)
  @POST("v1/auth/refresh") suspend fun refresh(@Body body: Map<String, String>,
    @Header("X-Refresh-Request") requestId: String): SessionDto
  @POST("v1/auth/logout") suspend fun logout(@Body body: Map<String, String>)
  @GET("v1/auth/me") suspend fun me(): SessionDto
  @POST("v1/auth/context") suspend fun personal(@Body body: Map<String, String?>): SessionDto
  @POST("v1/auth/consent") suspend fun accept(@Body body: Consent): AccountDto
  @PATCH("v1/me") suspend fun rename(@Body body: Map<String, String>): ProfileDto
  @GET("v1/me/avatar") suspend fun avatar(): okhttp3.ResponseBody
  @Multipart @PUT("v1/me/avatar") suspend fun uploadAvatar(@Part file: okhttp3.MultipartBody.Part)
  @DELETE("v1/me/avatar") suspend fun deleteAvatar()
  @GET("v1/me") suspend fun profile(): ProfileDto
  @GET("v1/public/events/{event}/bouts/{id}/highlights")
  suspend fun highlights(@Path("event") event: String, @Path("id") id: String): HighlightsDto
  @GET("v1/public/events/{event}/bouts?limit=1")
  suspend fun matBouts(@Path("event") event: String, @Query("venueNumber") number: Int): PageDto<BoutDto>
  @GET("v1/public/bouts/filters") suspend fun options(): OptionsDto
  @GET("v1/public/bouts") suspend fun page(
    @Query("q") q: String?, @Query("sport") sports: List<String>,
    @Query("regionCode") regions: List<String>, @Query("birthYear") years: List<Int>,
    @Query("cursor") cursor: String?
  ): PageDto<BoutDto>
  @PUT("v1/public/events/{event}/bouts/{id}/like")
  suspend fun like(@Path("event") event: String, @Path("id") id: String): LikeDto
  @DELETE("v1/public/events/{event}/bouts/{id}/like")
  suspend fun unlike(@Path("event") event: String, @Path("id") id: String): LikeDto
  @GET("v1/public/events/{event}/scoreboard/current")
  suspend fun currentScores(@Path("event") event: String, @Query("since") since: Long?): CurrentScoresDto
  @GET("v1/public/events/{event}/scoreboard")
  suspend fun scoreboard(@Path("event") event: String, @Query("cursor") cursor: String?): PageDto<ScoreDto>
}
