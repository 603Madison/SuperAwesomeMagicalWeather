package app.northvane.core

import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.Likelihood
import app.northvane.core.model.MorningIce
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.OutageRisk
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.Closures
import app.northvane.core.outlook.DriveAbility
import app.northvane.core.time.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The storm-v2 contract between platforms (issue #26). Scenarios are machine-frozen once into
 * docs/models/storm-v2-vectors.json; this suite — and web/test/storm-v2.test.mjs — then assert
 * the model and the TypeScript port agree with that file, case for case.
 *
 *   ./gradlew :core:jvmTest -Psamw.genVectors=true   # regenerate after deliberate model changes
 *   ./gradlew :core:jvmTest --tests "*StormV2*"      # verify
 */
class StormV2VectorsTest {

    private val zone = ZoneId.of("America/New_York")

    /** One forecast hour in vector form: snowCm is depth, rainMm and iceMm liquid. */
    private data class Hour(
        val t: String,
        val tempC: Double? = null,
        val snowCm: Double = 0.0,
        val iceMm: Double = 0.0,
        val rainMm: Double = 0.0,
        val windKph: Double? = null,
        val gustKph: Double? = null,
    )

    private data class Scenario(
        val name: String,
        val dayDate: String,
        val pop: Int?,
        val hours: List<Hour>,
        val blackIce: Likelihood? = null,
        val frost: Likelihood? = null,
        val adjacentSnowCm: List<Double> = emptyList(),
        val outage: OutageLevel? = null,
    )

    // Deliberate spread: quiet, plowable, school-shutting, glaze, melting, low confidence,
    // back-to-back, done-by-dawn, overnight-peak, and the store-tier multipliers.
    private val scenarios = listOf(
        Scenario("quiet dry day", "2026-12-09", 10, listOf(
            Hour("2026-12-09T06:00:00Z", 4.0), Hour("2026-12-09T07:00:00Z", 4.5),
            Hour("2026-12-09T11:00:00Z", 6.0), Hour("2026-12-09T16:00:00Z", 5.0),
            Hour("2026-12-09T22:00:00Z", 3.0), Hour("2026-12-09T23:30:00Z", 2.5),
        )),
        Scenario("8cm by dawn, light commute snow, cold", "2026-12-09", 85, listOf(
            Hour("2026-12-08T23:00:00Z", -6.0, snowCm = 3.0),
            Hour("2026-12-09T01:00:00Z", -6.5, snowCm = 3.0),
            Hour("2026-12-09T03:00:00Z", -7.0, snowCm = 2.0),
            Hour("2026-12-09T11:30:00Z", -5.0, snowCm = 1.6),
        )),
        Scenario("20cm with 5cm/h commute band and wind", "2026-12-09", 90, listOf(
            Hour("2026-12-08T21:00:00Z", -9.0, snowCm = 4.0),
            Hour("2026-12-08T22:00:00Z", -9.0, snowCm = 4.0),
            Hour("2026-12-09T00:00:00Z", -10.0, snowCm = 4.0),
            Hour("2026-12-09T06:30:00Z", -11.0, snowCm = 5.0, windKph = 45.0, gustKph = 65.0),
            Hour("2026-12-09T07:30:00Z", -11.5, snowCm = 5.0, windKph = 45.0, gustKph = 70.0),
        )),
        Scenario("black ice morning over a wet road", "2026-12-09", 70, listOf(
            Hour("2026-12-08T22:00:00Z", 1.5, rainMm = 1.2),
            Hour("2026-12-09T06:30:00Z", -1.5),
        ), blackIce = Likelihood.LIKELY, frost = Likelihood.LIKELY),
        Scenario("melting commute halves it", "2026-12-09", 80, listOf(
            Hour("2026-12-09T01:00:00Z", 0.5, snowCm = 6.0), // 8 PM the evening before
            Hour("2026-12-09T04:00:00Z", -0.2, snowCm = 2.0), // 11 PM
            Hour("2026-12-09T12:15:00Z", 1.8, snowCm = 1.0), // 7:15 AM commute, above freezing
        )),
        Scenario("low confidence pop 40", "2026-12-09", 40, listOf(
            Hour("2026-12-09T02:00:00Z", -4.0, snowCm = 6.0),
            Hour("2026-12-09T07:30:00Z", -4.0, snowCm = 2.0),
        )),
        Scenario("back-to-back storms push the stores", "2026-12-09", 90, listOf(
            Hour("2026-12-09T02:00:00Z", -3.0, snowCm = 6.0), // 9 PM the night before
            Hour("2026-12-09T12:30:00Z", -3.0, snowCm = 5.0), // 7:30 AM commute
        ), adjacentSnowCm = listOf(12.0)),
        Scenario("glaze day: 7mm of ice floors both tiers", "2026-12-09", 95, listOf(
            Hour("2026-12-09T00:00:00Z", -2.0, iceMm = 3.0),
            Hour("2026-12-09T07:00:00Z", -2.0, iceMm = 4.0),
        )),
        Scenario("done by dawn with a light pack", "2026-12-09", 75, listOf(
            Hour("2026-12-08T23:00:00Z", -3.0, snowCm = 6.0),
            Hour("2026-12-09T04:00:00Z", -3.0, snowCm = 0.5),
        )),
        Scenario("peaking at 5AM rides the plow queue", "2026-12-09", 85, listOf(
            Hour("2026-12-09T10:00:00Z", -6.0, snowCm = 7.0), // 5 AM local
            Hour("2026-12-09T12:30:00Z", -6.0, snowCm = 2.0), // 7:30 AM commute
        ), outage = OutageLevel.HIGH),
    )

    @Test
    fun verifyAgainstTheCommittedVectors() {
        if (System.getProperty("samw.genVectors") == "true") return // same run wrote them
        val file = java.io.File("../docs/models/storm-v2-vectors.json")
        if (!file.exists()) {
            println("storm-v2-vectors.json absent: run with -Psamw.genVectors=true")
            return
        }
        val root = Json.parseToJsonElement(file.readText()).jsonObject
        val cases = root["closures"]!!.jsonArray
        assertEquals(scenarios.size, cases.size, "scenario set changed: regenerate the vectors")
        for ((scenario, element) in scenarios.zip(cases)) {
            val case = element.jsonObject
            val got = case["expect"]!!.jsonObject
            val want = compute(scenario)
            assertEquals(want, got, "${scenario.name}: model moved off its golden numbers")
        }
    }

    @Test
    fun generateWhenAsked() {
        if (System.getProperty("samw.genVectors") != "true") return
        val root = buildJsonObject {
            put("modelVersion", "1")
            put("comment", "Golden inputs/outputs for closures + drive-ability (issue #26). " +
                "core StormV2VectorsTest and web/test/storm-v2.test.mjs both assert against this " +
                "file; regenerate deliberately with -Psamw.genVectors=true.")
            putJsonArray("closures") {
                for (s in scenarios) add(buildJsonObject {
                    put("name", s.name)
                    put("input", s.inputJson())
                    put("expect", compute(s))
                })
            }
        }
        java.io.File("../docs/models").mkdirs()
        java.io.File("../docs/models/storm-v2-vectors.json").writeText(
            Json { prettyPrint = true; explicitNulls = false }
                .encodeToString(JsonElement.serializer(), root) + "\n",
        )
        println("wrote docs/models/storm-v2-vectors.json")
    }

    /** Both models over one scenario: the numbers that become golden. */
    private fun compute(s: Scenario): JsonObject {
        val hours = s.hours.map { it.toModel() }
        val morning = MorningIce(frost = s.frost, blackIce = s.blackIce)
        val school = Closures.school(daily(s), hours, morning, zone)
        val stores = Closures.stores(
            daily(s), hours,
            s.adjacentSnowCm.map {
                DailyForecast(LocalDate.parse(s.dayDate).plusDays(1), "adj", null, null,
                    WeatherCondition.OVERCAST, true, null, 80, snowMm = it * 10.0)
            },
            s.outage?.let { OutageRisk(it, 50, emptyList()) }, morning, zone,
        )
        val report = DriveAbility.report(LocalDate.parse(s.dayDate), hours, zone)
        return buildJsonObject {
            put("school", riskJson(school))
            put("stores", riskJson(stores))
            put("drive", buildJsonObject {
                putJsonArray("levels") { report.hours.forEach { add(JsonPrimitive(it.level.ordinal)) } }
                putJsonArray("windows") {
                    report.windows.forEach {
                        add(buildJsonObject { put("name", it.name.name); put("level", it.level.ordinal) })
                    }
                }
            })
        }
    }

    private fun riskJson(r: app.northvane.core.outlook.ClosureRisk) = buildJsonObject {
        put("score", r.score)
        put("band", r.band.name)
        putJsonArray("factors") { r.factors.forEach { add(JsonPrimitive(it.kind.name)) } }
    }

    private fun daily(s: Scenario) = DailyForecast(
        LocalDate.parse(s.dayDate), "place", null, null, WeatherCondition.SNOW, true, "Snow", s.pop,
    )

    private fun Scenario.inputJson(): JsonObject {
        val day = dayDate
        val precipitationChance = pop
        val theHours = hours
        val glaze = blackIce?.name
        val rime = frost?.name
        val neighbours = adjacentSnowCm
        val grid = outage?.name
        return buildJsonObject {
            put("dayDate", day)
            put("pop", if (precipitationChance == null) JsonNull else JsonPrimitive(precipitationChance))
            putJsonArray("hours") {
                for (h in theHours) add(buildJsonObject {
                    put("t", h.t)
                    put("tempC", if (h.tempC == null) JsonNull else JsonPrimitive(h.tempC))
                    if (h.snowCm > 0) put("snowCm", h.snowCm)
                    if (h.iceMm > 0) put("iceMm", h.iceMm)
                    if (h.rainMm > 0) put("rainMm", h.rainMm)
                    put("windKph", if (h.windKph == null) JsonNull else JsonPrimitive(h.windKph))
                    put("gustKph", if (h.gustKph == null) JsonNull else JsonPrimitive(h.gustKph))
                })
            }
            put("blackIce", if (glaze == null) JsonNull else JsonPrimitive(glaze))
            put("frost", if (rime == null) JsonNull else JsonPrimitive(rime))
            putJsonArray("adjacentSnowCm") { neighbours.forEach { add(JsonPrimitive(it)) } }
            put("outage", if (grid == null) JsonNull else JsonPrimitive(grid))
        }
    }

    private fun Hour.toModel() = HourlyForecast(
        Instant.parse(t), tempC,
        if (snowCm > 0) WeatherCondition.SNOW else WeatherCondition.OVERCAST,
        false, null, 80, windKph, null, null,
        windGustKph = gustKph,
        precipitationMm = rainMm + snowCm / 10.0,
        snowMm = if (snowCm > 0) snowCm * 10.0 else 0.0,
        iceMm = iceMm,
    )
}
