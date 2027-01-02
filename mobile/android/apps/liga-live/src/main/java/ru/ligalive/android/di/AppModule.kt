package ru.ligalive.android.di

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import ru.ligalive.android.BuildConfig
import ru.ligalive.android.data.*
import ru.ligalive.android.domain.account.*
import ru.ligalive.android.domain.bout.*
import ru.ligalive.android.domain.broadcast.LoadBroadcast
import ru.ligalive.android.domain.feed.*
import ru.ligalive.android.domain.repository.AccountRepository
import ru.ligalive.android.domain.repository.BroadcastRepository
import ru.ligalive.android.domain.repository.BoutRepository
import ru.ligalive.android.domain.repository.FeedRepository
import ru.ligalive.android.domain.repository.TournamentRepository

@Module
@InstallIn(SingletonComponent::class)
object AppModule {
  @Provides @Singleton fun api(access: Access): Api = Network.create(BuildConfig.API, access)
  @Provides fun accounts(impl: DefaultAccountRepository): AccountRepository = impl
  @Provides fun bouts(impl: DefaultBoutRepository): BoutRepository = impl
  @Provides fun broadcast(impl: DefaultBroadcastRepository): BroadcastRepository = impl
  @Provides fun tournaments(impl: DefaultTournamentRepository): TournamentRepository = impl
  @Provides fun feed(impl: DefaultFeedRepository): FeedRepository = impl
  @Provides fun loadFeed(repository: FeedRepository) = LoadFeed(repository)
  @Provides fun toggleBoutLike(repository: FeedRepository) = ToggleBoutLike(repository)
  @Provides fun observeScores(repository: FeedRepository) = ObserveScores(repository)
  @Provides fun restoreAccount(repository: AccountRepository) = RestoreAccount(repository)
  @Provides fun login(repository: AccountRepository) = Login(repository)
  @Provides fun register(repository: AccountRepository) = Register(repository)
  @Provides fun acceptConsent(repository: AccountRepository) = AcceptConsent(repository)
  @Provides fun logout(repository: AccountRepository) = Logout(repository)
  @Provides fun loadProfile(repository: AccountRepository) = LoadProfile(repository)
  @Provides fun loadHighlights(repository: BoutRepository) = LoadHighlights(repository)
  @Provides fun observeCurrentMat(repository: BoutRepository) = ObserveCurrentMat(repository)
  @Provides fun loadBroadcast(repository: BroadcastRepository) = LoadBroadcast(repository)
}
