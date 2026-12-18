plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    application
}

// One version for the whole project: the Android app's versionName.
val samwVersion: String = Regex("versionName = \"([^\"]+)\"")
    .find(rootProject.file("app/build.gradle.kts").readText())?.groupValues?.get(1) ?: "dev"

version = samwVersion

// The version, for Services.version() at runtime. A task that writes a properties file rather
// than processResources' filesMatching/expand: this project enables the configuration cache,
// which can't serialize an expand closure that captures the build script.
abstract class WriteVersionProperties : DefaultTask() {
    @get:Input abstract val versionText: Property<String>
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun write() {
        val file = outputDir.asFile.get().resolve("samw-version.properties")
        file.writeText("version=${versionText.get()}\n")
    }
}

val versionPropertiesDir = layout.buildDirectory.dir("generated/samw-version")
val writeVersionProperties by tasks.registering(WriteVersionProperties::class) {
    versionText.set(samwVersion)
    outputDir.set(versionPropertiesDir)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

application {
    mainClass.set("app.northvane.server.MainKt")
    applicationName = "samw-server"
}

// The web app, built by `npm run build` in web/ into web/dist, is served from the jar.
val webDist = rootProject.layout.projectDirectory.dir("web/dist")

tasks.processResources {
    // from the task, so the copy runs after it writes (a bare directory provider would infer no dependency).
    from(writeVersionProperties)
    from(webDist) { into("web") }
}

dependencies {
    implementation(libs.ktor.server.core)
    implementation(libs.ktor.server.netty)
    // Netty with its security fixes, over the older one Ktor asks for.
    implementation(platform(libs.netty.bom))
    implementation(libs.ktor.server.content.negotiation)
    implementation(libs.ktor.server.status.pages)
    implementation(libs.ktor.server.call.logging)
    implementation(libs.ktor.server.forwarded.header)
    implementation(libs.ktor.server.default.headers)
    implementation(libs.ktor.serialization.kotlinx.json)
    implementation(libs.ktor.client.core)
    implementation(libs.ktor.client.cio)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.logback.classic)

    testImplementation(libs.junit)
    testImplementation(libs.ktor.server.test.host)
    testImplementation(libs.kotlinx.coroutines.test)
}
