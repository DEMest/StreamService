# JUnit находит тесты, правила и конструкторы через reflection.
-keep class ru.ligalive.android.**Test { *; }
-keep class org.junit.** { *; }
-keep class androidx.test.** { *; }
-keepattributes *Annotation*
