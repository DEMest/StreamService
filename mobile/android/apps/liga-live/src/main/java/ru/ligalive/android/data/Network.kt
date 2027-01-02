package ru.ligalive.android.data

import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import ru.ligalive.android.BuildConfig
import javax.inject.Inject
import javax.inject.Singleton

val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

@Singleton class Access @Inject constructor() {
  @Volatile var token: String? = null
}

object Network {
  fun create(base: String, access: Access): Api {
    // Авторизация и профиль работают только с прямыми ответами API.
    val client = OkHttpClient.Builder().followRedirects(false).addInterceptor { chain ->
      val request = chain.request().newBuilder()
        .header("X-Client", "app")
        .header("X-Client-Version", "android/" + BuildConfig.VERSION_NAME)
      when (chain.request().url.encodedPath) {
        "/v1/auth/sign-in/start", "/v1/auth/sign-in/verify", "/v1/auth/register",
        "/v1/auth/devices/recheck", "/v1/auth/devices/resend-check", "/v1/auth/devices/resume",
        "/v1/auth/forgot-password", "/v1/auth/reset-password", "/v1/auth/verify-email",
        "/v1/auth/sign-in/resend", "/v1/auth/recovery/start", "/v1/auth/recovery/address",
        "/v1/auth/recovery/resend-address", "/v1/auth/recovery/confirm",
        "/v1/auth/refresh", "/v1/auth/logout" -> Unit
        else -> access.token?.let { request.header("Authorization", "Bearer $it") }
      }
      chain.proceed(request.build())
    }.build()
    return Retrofit.Builder().baseUrl(base).client(client)
      .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
      .build().create(Api::class.java)
  }
}
