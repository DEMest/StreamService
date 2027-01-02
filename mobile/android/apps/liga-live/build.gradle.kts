import java.util.Properties

plugins {
  alias(libs.plugins.android)
  alias(libs.plugins.kotlin)
  alias(libs.plugins.compose)
  alias(libs.plugins.serialization)
  alias(libs.plugins.ksp)
  alias(libs.plugins.hilt)
}

val legal = rootProject.file("../../apps/api/src/common/legal-version.json")
val consent = groovy.json.JsonSlurper().parse(legal) as Map<*, *>

android {
  namespace = "ru.ligalive.android"
  compileSdk = 36
  sourceSets["main"].assets.srcDir(rootProject.file("../../apps/web/public/afisha-art"))
  defaultConfig {
    applicationId = "ru.ligalive.android"
    manifestPlaceholders["appLabel"] = "Liga Live"
    manifestPlaceholders["verifySite"] = "false"
    buildConfigField("String", "CONSENT", "\"${consent["version"]}\"")
    minSdk = 26
    targetSdk = 36
    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    versionCode = 2
    versionName = "1.0"
    buildConfigField("String", "API", "\"https://api.liga-live.ru/\"")
    buildConfigField("String", "SITE", "\"https://liga-live.ru\"")
  }
  // Подпись включается явно. Обычная сборка и синхронизация IDE не читают ключи.
  val releaseKey = providers.gradleProperty("ligaSigningFile").orNull?.let { path ->
    val config = rootProject.file(path).canonicalFile
    val repo = rootProject.file("../..").canonicalFile
    require(config.isFile && !config.startsWith(repo)) { "Укажите файл подписи вне репозитория" }
    val values = Properties().apply { config.reader().use { load(it) } }
    fun required(key: String) = requireNotNull(values.getProperty(key)?.takeIf { it.isNotBlank() }) {
      "Отсутствует параметр подписи $key"
    }
    val store = config.resolveSibling(required("storeFile")).canonicalFile
    require(store.isFile && !store.startsWith(repo)) { "Укажите хранилище ключей вне репозитория" }
    signingConfigs.create("release") {
      storeFile = store
      storePassword = required("storePassword")
      keyAlias = required("keyAlias")
      keyPassword = required("keyPassword")
      storeType = values.getProperty("storeType", "PKCS12")
      enableV2Signing = true
      enableV3Signing = true
    }
  }
  val releaseTests = providers.gradleProperty("releaseTests").orNull == "true"
  if (releaseTests) {
    testBuildType = "releaseCheck"
    providers.environmentVariable("DEMO_VIEWER_PASSWORD").orNull?.let {
      defaultConfig.testInstrumentationRunnerArguments["viewerPassword"] = it
    }
  }
  buildTypes {
    release {
      manifestPlaceholders["verifySite"] = "true"
      signingConfig = releaseKey
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
    if (releaseTests) create("releaseCheck") {
      initWith(getByName("release"))
      manifestPlaceholders["verifySite"] = "false"
      // R8 должен видеть вызовы из тестов при оптимизации кода приложения.
      sourceSets["androidTest"].java.setSrcDirs(emptyList<String>())
      sourceSets.maybeCreate("releaseCheck").java.srcDir("src/androidTest/java")
      proguardFiles("src/releaseCheck/tests.pro")
      testProguardFiles("src/releaseCheck/tests.pro")
      signingConfig = signingConfigs.getByName("debug")
      applicationIdSuffix = ".release.demo.ci"
      matchingFallbacks += "release"
      buildConfigField("String", "API", "\"http://127.0.0.1:3101/\"")
      buildConfigField("String", "SITE", "\"http://127.0.0.1:3101\"")
    }
    debug {
      val demo = providers.gradleProperty("playerDemo").orNull == "true"
      val local = "http://127.0.0.1:3101"
      if (demo) {
        // connectedDebugAndroidTest удаляет тестируемое приложение после запуска.
        val playerTest = providers.gradleProperty("android.testInstrumentationRunnerArguments.playerMode").isPresent
        applicationIdSuffix = if (playerTest) ".demo.ci" else ".demo"
        manifestPlaceholders["appLabel"] = "Liga Live Demo"
      }
      val api = if (demo) local else providers.gradleProperty("ligaApi").getOrElse("http://10.0.2.2:3001")
      val site = if (demo) local else providers.gradleProperty("ligaSite").getOrElse("http://10.0.2.2:3000")
      buildConfigField("String", "API", "\"${api.trimEnd('/')}/\"")
      buildConfigField("String", "SITE", "\"${site.trimEnd('/')}\"")
    }
  }
  buildFeatures { compose = true; buildConfig = true }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  kotlinOptions { jvmTarget = "17" }
}

dependencies {
  val composeBom = platform("androidx.compose:compose-bom:2025.05.01")
  implementation(composeBom)
  androidTestImplementation(composeBom)
  implementation("androidx.compose.material3:material3")
  implementation("androidx.activity:activity-compose:1.10.1")
  implementation("androidx.navigation:navigation-compose:2.9.0")
  implementation("androidx.hilt:hilt-navigation-compose:1.2.0")
  implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.0")
  implementation("androidx.datastore:datastore-preferences:1.1.7")
  implementation("com.google.dagger:hilt-android:${libs.versions.hilt.get()}")
  ksp("com.google.dagger:hilt-compiler:${libs.versions.hilt.get()}")
  implementation("com.squareup.retrofit2:retrofit:2.11.0")
  implementation("com.squareup.retrofit2:converter-kotlinx-serialization:2.11.0")
  implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")
  implementation("com.squareup.okhttp3:okhttp:4.12.0")
  implementation("io.socket:socket.io-client:2.1.1") { exclude(group = "org.json", module = "json") }
  implementation("io.coil-kt:coil-compose:2.7.0")
  implementation("io.coil-kt:coil-svg:2.7.0")
  for (component in listOf("exoplayer", "exoplayer-hls", "ui")) {
    implementation("androidx.media3:media3-$component:${libs.versions.media.get()}")
  }
  androidTestImplementation("androidx.compose.ui:ui-test-junit4")
  androidTestImplementation("androidx.test:runner:1.7.0")
  if (android.testBuildType == "releaseCheck") {
    add("releaseCheckImplementation", "androidx.compose.ui:ui-test-manifest")
    add("releaseCheckImplementation", "androidx.compose.ui:ui-test-junit4")
    add("releaseCheckImplementation", "androidx.test:runner:1.7.0")
    add("releaseCheckImplementation", "com.google.errorprone:error_prone_annotations:2.28.0")
  }
  debugImplementation("androidx.compose.ui:ui-test-manifest")
  testImplementation("junit:junit:4.13.2")
  testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
}

tasks.withType<Test>().configureEach {
  // При явном запуске с локальным API запросы должны дойти до сервера.
  if (System.getenv("LIGA_TEST_API") != null) outputs.upToDateWhen { false }
}

// Используем adb из SDK проекта. Все три команды работают с одним устройством.
if (providers.gradleProperty("playerDemo").orNull == "true") {
  val adb = androidComponents.sdkComponents.adb.get().asFile
  val reverseDemo = tasks.register<Exec>("reversePlayerDemo") {
    commandLine(adb, "reverse", "tcp:3101", "tcp:3101")
  }
  val installDemo = tasks.register<Exec>("installPlayerDemo") {
    dependsOn(reverseDemo, "assembleDebug")
    val apk = layout.buildDirectory.file("outputs/apk/debug/${project.name}-debug.apk")
    commandLine(adb, "install", "-r", apk.get().asFile)
  }
  tasks.register<Exec>("runPlayerDemo") {
    group = "application"
    description = "Устанавливает и открывает Liga Live Demo на подключённом устройстве"
    dependsOn(installDemo)
    commandLine(adb, "shell", "am", "start", "-W", "-n", "ru.ligalive.android.demo/ru.ligalive.android.MainActivity")
  }
}
