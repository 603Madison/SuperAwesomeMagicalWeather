package app.northvane.core

import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.Likelihood
import app.northvane.core.model.MorningIce
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.OutageRisk
import app.northvane.core.model.ObservedDay
import app.northvane.core.model.WeatherAlert
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.Closures
import app.northvane.core.outlook.DriveAbility
import app.northvane.core.outlook.FloodRiskModel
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
import kotlin.test.assertTrue

/**
 * The storm-v2 contract between platforms (issue #26). Scenarios are machine-frozen once into
 * docs/models/storm-v2-vectors.json; this suite — and web/test/storm-v2.test.mjs — then assert
 * the model and the TypeScript port agree with that file, case for case.
 *
 *   ./gradlew :core:jvmTest -Psamw.genVectors=true   # regenerate after deliberate model changes
 *   ./gradlew :core:jvmTest --tests "*StormV2*"      # verify
 */
class StormV2VectorsTest {

    private companion object {
        /** Bump with every deliberate model change; web/test/storm-v2.test.mjs asserts it too. */
        const val MODEL_VERSION = "9"
    }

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
        /** Kinds for the stubbed outage's factors (OutageFactor names) — the stores OUTAGE term
         * only counts ice/snow causes (owner 2026-12-28: gusts must not close anything). */
        val outageKinds: List<String> = emptyList(),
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
        // modelVersion 9: nothing falls this morning, so no EARLY_END (it read 31, "storm
        // finishing before dawn"): bare black ice floors at 45.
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
        // The 2026-12-28 gate, both sides: 12 cm already in the lots, an outage risk that is
        // HIGH from wind alone (GUSTS) must not add the stores term...
        Scenario("windy lots: gust outage does not close stores", "2026-12-09", 90, listOf(
            Hour("2026-12-08T22:00:00Z", -5.0, snowCm = 6.0),
            Hour("2026-12-09T00:00:00Z", -5.0, snowCm = 6.0),
            Hour("2026-12-09T12:00:00Z", -4.0, windKph = 70.0, gustKph = 95.0),
        ), outage = OutageLevel.HIGH, outageKinds = listOf("GUSTS")),
        // ...while the identical day whose outage is caused by ICE weight does.
        Scenario("icy lots: ice outage does close stores", "2026-12-09", 90, listOf(
            Hour("2026-12-08T22:00:00Z", -5.0, snowCm = 6.0),
            Hour("2026-12-09T00:00:00Z", -5.0, snowCm = 6.0),
            Hour("2026-12-09T12:00:00Z", -4.0, windKph = 70.0, gustKph = 95.0),
        ), outage = OutageLevel.HIGH, outageKinds = listOf("ICE")),
        // modelVersion 8 (2026-12-28 review): 20 cm falling 6–11 PM, then a dry −8 °C night.
        // Closures read SHUT; the day's drive strip ("driveDay", DriveAbility.forDay) must carry
        // the evening's snow into the morning instead of starting its ledger at midnight.
        Scenario("evening dump then a dry cold commute", "2026-12-09", 90, listOf(
            Hour("2026-12-08T23:00:00Z", -8.0, snowCm = 4.0), // 6 PM the evening before
            Hour("2026-12-09T00:00:00Z", -8.0, snowCm = 4.0),
            Hour("2026-12-09T01:00:00Z", -8.0, snowCm = 4.0),
            Hour("2026-12-09T02:00:00Z", -8.0, snowCm = 4.0),
            Hour("2026-12-09T03:00:00Z", -8.0, snowCm = 4.0), // 10 PM
            Hour("2026-12-09T06:00:00Z", -8.0), // 1 AM, dry
            Hour("2026-12-09T12:00:00Z", -8.0), // 7 AM commute, dry
            Hour("2026-12-09T13:00:00Z", -8.0),
        )),
        // ...and the morning's facts stay the morning's: "done by dawn with a light pack" plus a
        // separate 24 cm three days later must score exactly like the pack alone (it read 37).
        Scenario("unrelated snow three days later changes nothing", "2026-12-09", 75, listOf(
            Hour("2026-12-08T23:00:00Z", -3.0, snowCm = 6.0),
            Hour("2026-12-09T04:00:00Z", -3.0, snowCm = 0.5),
            Hour("2026-12-12T12:00:00Z", -6.0, snowCm = 8.0),
            Hour("2026-12-12T13:00:00Z", -6.0, snowCm = 8.0),
            Hour("2026-12-12T14:00:00Z", -6.0, snowCm = 8.0),
        )),
    )

    /** Flood inputs: liquid totals on the day, heaviest hours, 7 antecedent observed days, alerts, gauge. */
    private data class FloodCase(
        val name: String,
        val dayTotalMm: Double,
        val worstHourMm: Double = 0.0,
        val weekMm: List<Double> = emptyList(),
        val coldWeek: Boolean = false,
        val alertEvents: List<String> = emptyList(),
        val riverChange6hM: Double? = null,
    )

    private val floodCases = listOf(
        FloodCase("dry calm week", 0.0),
        FloodCase("20 mm onto a full sponge", 20.0, 4.0, weekMm = listOf(20.0, 25.0, 30.0, 25.0, 15.0, 10.0, 8.0)),
        FloodCase("100 mm day, thirsty ground", 100.0, 8.0, weekMm = listOf(0.0, 0.0, 1.0, 0.0, 0.0, 2.0, 0.0)),
        FloodCase("40 mm onto a saturated week", 40.0, 6.0, weekMm = listOf(25.0, 30.0, 20.0, 15.0, 12.0, 10.0, 8.0)),
        FloodCase("30 mm/h burst triggers the rate term", 45.0, 30.0, weekMm = listOf(5.0, 4.0, 6.0, 3.0, 2.0, 5.0, 4.0)),
        FloodCase("flood warning dwarfs the weather", 12.0, 3.0, weekMm = listOf(5.0, 2.0, 1.0, 3.0, 2.0, 1.0, 0.0), alertEvents = listOf("Flood Warning")),
        FloodCase("flash flood warning at night", 0.0, alertEvents = listOf("Flash Flood Warning")),
        FloodCase("frozen week sheds the rain", 18.0, 5.0, weekMm = listOf(2.0, 1.0, 3.0, 0.0, 2.0, 1.0, 2.0), coldWeek = true),
        FloodCase("river climbing past a metre", 8.0, 2.0, weekMm = listOf(12.0, 10.0, 14.0, 8.0, 10.0, 12.0, 9.0), riverChange6hM = 0.9),
        // modelVersion 8: products match longest name first, so the coastal rows are reachable.
        FloodCase("coastal flood warning floors at its own 70", 5.0, 1.0, alertEvents = listOf("Coastal Flood Warning")),
        FloodCase("coastal flood advisory floors at its own 35", 5.0, 1.0, alertEvents = listOf("Coastal Flood Advisory")),
        FloodCase("hydrologic outlook alone stays low", 0.0, alertEvents = listOf("Hydrologic Outlook")),
    )

    /** Outage scenarios: the wind-only ceiling and the bare-season trim (owner tuning request). */
    private data class OutageCase(
        val name: String,
        val dayDate: String,
        val gustKph: Double?,
        val windKph: Double? = null,
        val rainMm: Double = 0.0,
        val snowMm: Double = 0.0,
        val iceMm: Double = 0.0,
        val thunder: Int = 0,
        val alertEvents: List<String> = emptyList(),
    )

    private val outageCases = listOf(
        OutageCase("seacoast gusts only, bare December", "2026-12-24", 64.4, windKph = 32.2), // 40/20 mph
        OutageCase("55 mph gusts, nothing else, bare", "2026-12-26", 88.5, windKph = 56.3),
        OutageCase("gusts plus two inches of rain", "2026-12-26", 72.4, rainMm = 50.8),
        OutageCase("ice storm with wind keeps its ceiling", "2027-01-08", 64.4, iceMm = 12.7),
        OutageCase("leaf-on October gusts", "2027-10-01", 88.5),
        // Barrington 2026-12-25 (owner: "should be elevated, not high unless there's a real
        // storm"): 45 mph gusts + 3 in of rain under a Wind Advisory, power never flickered.
        OutageCase("bare wind-and-rain advisory day stays elevated", "2026-12-25", 72.4,
            rainMm = 76.2, alertEvents = listOf("Wind Advisory")),
        // The exemption: the same day under a High Wind Warning (damaging-wind product, floor
        // 60) is a real storm and earns HIGH again.
        OutageCase("same wind under a warning is not capped", "2026-12-25", 72.4,
            rainMm = 76.2, alertEvents = listOf("High Wind Warning")),
        // Portsmouth 2026-12-28 (owner, second call: "Very high should be reserved for like, a
        // category 4 hurricane or record-breaking ice storm"): the bare-season 56 mph nor'easter
        // with rain and a High Wind WATCH stops at HIGH — wind alone, however loud.
        OutageCase("bare 56 mph nor'easter stops at high", "2026-12-28", 90.1, windKph = 49.9,
            rainMm = 94.7, alertEvents = listOf("High Wind Watch")),
        // And the red end of the spectrum stays reachable: hurricane-force wind under a
        // Hurricane Warning (floor 85) is exactly what VERY_HIGH means.
        OutageCase("hurricane warning keeps its red", "2027-09-15", 160.9, alertEvents = listOf("Hurricane Warning")),
        // modelVersion 8 (2026-12-28 review): a 20% thunder chance (score 5) is not a physical
        // wire-carrier — the Portsmouth nor'easter stays at HIGH (it read 85 VERY_HIGH).
        OutageCase("a 20% thunder chance does not unlock red", "2026-12-28", 90.1, windKph = 49.9,
            rainMm = 94.7, thunder = 20, alertEvents = listOf("High Wind Watch")),
        // ...nor does two inches of snow (score 2.5) unlock HIGH through the bare season.
        OutageCase("two inches of snow does not unlock high", "2026-12-26", 80.5, windKph = 40.0,
            rainMm = 50.8, snowMm = 50.8),
    )

    @Test
    fun verifyAgainstTheCommittedVectors() {
        if (System.getProperty("samw.genVectors") == "true") return // same run wrote them
        val file = java.io.File("../docs/models/storm-v2-vectors.json")
        // A missing file is a broken contract, not a pass: the web suite reads the same file.
        assertTrue(file.exists(), "docs/models/storm-v2-vectors.json is missing: regenerate with -Psamw.genVectors=true")
        val root = Json.parseToJsonElement(file.readText()).jsonObject
        assertEquals(MODEL_VERSION, root["modelVersion"]!!.jsonPrimitive.content, "modelVersion changed: regenerate the vectors")
        val cases = root["closures"]!!.jsonArray
        assertEquals(scenarios.size, cases.size, "scenario set changed: regenerate the vectors")
        for ((scenario, element) in scenarios.zip(cases)) {
            val case = element.jsonObject
            val got = case["expect"]!!.jsonObject
            val want = compute(scenario)
            assertEquals(want, got, "${scenario.name}: model moved off its golden numbers")
        }
        val floods = root["flood"]!!.jsonArray
        assertEquals(floodCases.size, floods.size, "flood case set changed: regenerate the vectors")
        for ((floodCase, element) in floodCases.zip(floods)) {
            assertEquals(computeFlood(floodCase), element.jsonObject["expect"]!!.jsonObject,
                "${floodCase.name}: flood model moved off its golden numbers")
        }
        val outages = root["outage"]!!.jsonArray
        assertEquals(outageCases.size, outages.size, "outage case set changed: regenerate the vectors")
        for ((outageCase, element) in outageCases.zip(outages)) {
            assertEquals(computeOutage(outageCase), element.jsonObject["expect"]!!.jsonObject,
                "${outageCase.name}: outage estimator moved off its golden numbers")
        }
    }

    @Test
    fun generateWhenAsked() {
        if (System.getProperty("samw.genVectors") != "true") return
        val root = buildJsonObject {
            put("modelVersion", MODEL_VERSION)
            put("comment", "Golden inputs/outputs for closures + drive-ability + flood risk + outage risk (issue #26, the flood chip, and the 2026-12-25 + 2026-12-27 recalibrations + the 2026-12-28 wind-out-of-closures rule + the 2026-12-28 review fixes: one morning's window for closures, the evening-seeded drive day, the outage carrier minimums, longest-name flood products; modelVersion 9: EARLY_END only after snow or ice that actually fell). " +
                "core StormV2VectorsTest and web/test/storm-v2.test.mjs both assert against this " +
                "file; regenerate deliberately with -Psamw.genVectors=true.")
            putJsonArray("closures") {
                for (s in scenarios) add(buildJsonObject {
                    put("name", s.name)
                    put("input", s.inputJson())
                    put("expect", compute(s))
                })
            }
            putJsonArray("flood") {
                for (f in floodCases) add(buildJsonObject {
                    put("name", f.name)
                    put("input", buildJsonObject {
                        put("dayTotalMm", f.dayTotalMm)
                        put("worstHourMm", f.worstHourMm)
                        putJsonArray("weekMm") { f.weekMm.forEach { add(JsonPrimitive(it)) } }
                        put("coldWeek", f.coldWeek)
                        putJsonArray("alertEvents") { f.alertEvents.forEach { add(JsonPrimitive(it)) } }
                        put("riverChange6hM", f.riverChange6hM?.let { JsonPrimitive(it) } ?: JsonNull)
                    })
                    put("expect", computeFlood(f))
                })
            }
            putJsonArray("outage") {
                for (o in outageCases) add(buildJsonObject {
                    put("name", o.name)
                    put("input", buildJsonObject {
                        put("dayDate", o.dayDate)
                        put("gustKph", if (o.gustKph == null) JsonNull else JsonPrimitive(o.gustKph))
                        put("windKph", if (o.windKph == null) JsonNull else JsonPrimitive(o.windKph))
                        put("rainMm", o.rainMm)
                        put("snowMm", o.snowMm)
                        put("iceMm", o.iceMm)
                        put("thunder", o.thunder)
                        putJsonArray("alertEvents") { o.alertEvents.forEach { add(JsonPrimitive(it)) } }
                    })
                    put("expect", computeOutage(o))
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
    private fun computeOutage(o: OutageCase): JsonObject {
        val day = DailyForecast(LocalDate.parse(o.dayDate), "place", 2.0, -4.0, WeatherCondition.WINDY, true, "Windy", 60,
            gustMaxKph = o.gustKph, windMaxKph = o.windKph, precipitationMm = o.rainMm.takeIf { it > 0.0 },
            snowMm = o.snowMm.takeIf { it > 0.0 }, iceMm = o.iceMm.takeIf { it > 0.0 }, thunderChance = o.thunder.takeIf { it > 0 })
        val alerts = o.alertEvents.map { event ->
            WeatherAlert(id = "o-$event", threadId = "o-$event", event = event, headline = null,
                description = null, instruction = null, severity = app.northvane.core.model.AlertSeverity.MODERATE,
                urgency = null, certainty = null, category = app.northvane.core.model.AlertCategory.OTHER,
                onset = app.northvane.core.time.Instant.parse("${o.dayDate}T12:00:00Z"), expires = app.northvane.core.time.Instant.parse("${o.dayDate}T23:00:00Z"))
        }
        val risk = app.northvane.core.outage.OutageEstimator.estimate(day, alerts, zone)
        return buildJsonObject {
            put("level", risk.level.name)
            put("score", risk.score)
            putJsonArray("factors") { risk.factors.forEach { add(JsonPrimitive(it.kind.name)) } }
        }
    }

    private fun computeFlood(c: FloodCase): JsonObject {
        val dayDate = LocalDate.parse("2026-12-09")
        val day = DailyForecast(dayDate, "place", null, null, WeatherCondition.RAIN, true, "Rain", 90,
            precipitationMm = c.dayTotalMm)
        val hours = listOf(
            HourlyForecast("2026-12-09T13:00:00Z".let { app.northvane.core.time.Instant.parse(it) }, 6.0,
                WeatherCondition.RAIN, true, "Rain", 90, null, null, null, precipitationMm = c.worstHourMm),
            HourlyForecast(app.northvane.core.time.Instant.parse("2026-12-09T14:00:00Z"), 6.0,
                WeatherCondition.RAIN, true, "Rain", 90, null, null, null, precipitationMm = c.dayTotalMm / 10.0),
        )
        val history = c.weekMm.mapIndexed { i, mm ->
            ObservedDay(dayDate.minusDays((c.weekMm.size - i).toLong()), if (c.coldWeek) -2.0 else 8.0,
                if (c.coldWeek) -8.0 else 1.0, mm)
        }
        val alerts = c.alertEvents.map { event ->
            WeatherAlert(id = "a-$event", threadId = "a-$event", event = event, headline = null,
                description = null, instruction = null, severity = app.northvane.core.model.AlertSeverity.SEVERE,
                urgency = null, certainty = null, category = app.northvane.core.model.AlertCategory.WARNING,
                onset = app.northvane.core.time.Instant.parse("2026-12-09T12:00:00Z"),
                expires = app.northvane.core.time.Instant.parse("2026-12-10T00:00:00Z"))
        }
        val risk = FloodRiskModel.estimate(day, hours, history, alerts, zone, c.riverChange6hM)
        return buildJsonObject {
            put("level", risk.level.name)
            put("score", risk.score)
            put("alertEvent", if (risk.alertEvent == null) JsonNull else JsonPrimitive(risk.alertEvent))
            putJsonArray("factors") { risk.factors.forEach { add(JsonPrimitive(it.kind.name)) } }
        }
    }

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
            s.outage?.let { lvl ->
                OutageRisk(lvl, 50, s.outageKinds.map { app.northvane.core.model.OutageFactor(app.northvane.core.model.OutageFactor.Kind.valueOf(it)) })
            }, morning, zone,
        )
        val report = DriveAbility.report(LocalDate.parse(s.dayDate), hours, zone)
        // What the apps draw for the day (modelVersion 8): only the day's hours, the ledger
        // seeded from 18:00 the evening before.
        val day = DriveAbility.forDay(LocalDate.parse(s.dayDate), hours, zone)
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
            put("driveDay", buildJsonObject {
                putJsonArray("levels") { day?.hours?.forEach { add(JsonPrimitive(it.level.ordinal)) } }
                putJsonArray("windows") {
                    day?.windows?.forEach {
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
            putJsonArray("outageKinds") { outageKinds.forEach { add(JsonPrimitive(it)) } }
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
