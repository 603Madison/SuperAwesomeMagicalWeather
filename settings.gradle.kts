pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    // Modules may not declare their own repositories; everything resolves from
    // these two well-known sources only.
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
    }
}

rootProject.name = "SuperAwesomeMagicalWeather"

// server: the self-hosted server and its web app (web/, built into the jar). It is standalone
// Kotlin/JVM. The other modules need the Android SDK, which the server's container image
// is built without (SAMW_SERVER_ONLY=1), the same way SuperAwesomeMagicalHealth gates :android.
include(":server")
if (System.getenv("SAMW_SERVER_ONLY") == null) {
    include(":core")
    include(":ui")
    include(":shared")
    include(":app")
    include(":mini")
    include(":desktop")
    include(":wear")
}
