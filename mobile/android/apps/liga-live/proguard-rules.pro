# Retrofit получает типы ответов suspend-методов из generic-сигнатур.
# Сами DTO участвуют в запросах через reflection и kotlinx.serialization.
-keepattributes Signature,InnerClasses,EnclosingMethod
-keep,allowoptimization,allowobfuscation interface ru.ligalive.android.data.Api { *; }
-keep,allowoptimization,allowobfuscation class ru.ligalive.android.data.dto.** { *; }
