package ru.ligalive.android.data

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.domain.Repository
import javax.inject.Inject
import javax.inject.Singleton

val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

@Singleton class Access @Inject constructor() {
  @Volatile var token: String? = null
}

@Module
@InstallIn(SingletonComponent::class)
object Network {
  @Provides fun repository(impl: LigaRepository): Repository = impl

  @Provides @Singleton fun api(access: Access): Api = create(BuildConfig.API, access)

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
