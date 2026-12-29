plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val buildVersion: String = (System.getenv("BUILD_VERSION") ?: "1.6.0").removePrefix("v")
val buildCommit: String = (System.getenv("BUILD_COMMIT") ?: System.getenv("GITHUB_SHA") ?: "dev").take(7)

android {
    namespace = "info.hotrogiaiphapso.myai.extended"
    compileSdk = 34

    defaultConfig {
        applicationId = "info.hotrogiaiphapso.myai.extended"
        minSdk = 26
        targetSdk = 34
        versionCode = 10600
        versionName = "$buildVersion-$buildCommit"

        buildConfigField("String", "AGENT_VERSION", "\"$buildVersion\"")
        buildConfigField("String", "BUILD_COMMIT", "\"$buildCommit\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
