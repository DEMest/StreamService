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
    val client = OkHttpClient.Builder().addInterceptor { chain ->
      val request = chain.request().newBuilder()
        .header("X-Client", "app")
        .header("X-Client-Version", "android/" + BuildConfig.VERSION_NAME)
      access.token?.let { request.header("Authorization", "Bearer $it") }
      chain.proceed(request.build())
    }.build()
    return Retrofit.Builder().baseUrl(base).client(client)
      .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
      .build().create(Api::class.java)
  }
}
