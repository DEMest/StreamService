# Мобильные приложения

Откройте [Android-проект](android/README.md) в Android Studio из каталога `mobile/android/`.
Gradle Wrapper, каталог версий и конфигурации запуска общие для Android-приложений.

| Приложение | Каталог | Gradle-модуль |
| --- | --- | --- |
| Liga Live | [android/apps/liga-live](android/apps/liga-live/) | `:apps:liga-live` |

Новое Android-приложение добавляется в `android/apps/<имя>/` со своим
`build.gradle.kts` и `applicationId`. Подключите его в
[settings.gradle.kts](android/settings.gradle.kts) через `include(":apps:<имя>")`.
