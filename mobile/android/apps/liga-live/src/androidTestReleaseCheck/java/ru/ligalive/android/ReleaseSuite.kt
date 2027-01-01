package ru.ligalive.android

import org.junit.runner.RunWith
import org.junit.runners.Suite

@RunWith(Suite::class)
@Suite.SuiteClasses(
  SessionViewModelTest::class, SessionRotationTest::class, LigaUiTest::class, TournamentDemoTest::class,
  PlayerDemoTest::class, ReleaseJourneyTest::class
)
class ReleaseSuiteTest
