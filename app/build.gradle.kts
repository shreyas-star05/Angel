plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.angel.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.angel.app"
        minSdk = 26          // Android 8 and newer
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    // One fixed key, so every new build installs over the previous one and keeps the data.
    signingConfigs {
        create("angel") {
            storeFile = file("angel.jks")
            storePassword = "angelkey"
            keyAlias = "angel"
            keyPassword = "angelkey"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("angel")
            resValue("string", "app_name", "Angel")
        }
        debug {
            // Separate test app for the CI emulator check; it can load sample data.
            applicationIdSuffix = ".debug"
            signingConfig = signingConfigs.getByName("angel")
            resValue("string", "app_name", "Angel test")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.12.1")
}
