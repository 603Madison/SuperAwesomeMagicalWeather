package com.weather.server

import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermission
import java.security.Signature
import java.time.Instant
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * VAPID identity: file discipline (0600, atomic), ES256 JWT structure, and the DER→raw signature
 * conversion. Uses one FIXED key pair (below) and never pins a signature value — ECDSA picks a
 * random nonce per sign, so structure and verification are what we can assert.
 */
class VapidTest {
    // A constant P-256 pair: PKCS#8 (base64) and the raw uncompressed point (base64url).
    private val fixedPrivate = "MEECAQAwEwYHKoZIzj0CAQYIKoZIzj0DAQcEJzAlAgEBBCBB4qKDubE0k+CyTW7AgnK6Fe0TEyxlEVLlWC4S45ocNw=="
    private val fixedPublic = "BJVPgwpnbXT9nOJMdQEr3shO830wwastsCdNZSdmMVI-yUV7sqG_T4UCKUNvKdpxbTR3EGp2uJkda5HYgduZqos"

    private fun tempDir(): File = Files.createTempDirectory("samw-vapid").toFile().apply { deleteOnExit() }

    @Test
    fun keyPairIsGeneratedOnceThenReusedFromDisk() {
        val dir = tempDir()
        val first = VapidKeys.loadOrCreate(dir)
        val second = VapidKeys.loadOrCreate(dir)
        assertEquals(first.publicKeyB64, second.publicKeyB64) // same identity across restarts
        val file = File(dir, "vapid.json")
        assertTrue(file.isFile)
        val perms = Files.getPosixFilePermissions(file.toPath())
        assertEquals(
            setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE),
            perms, // mode 0600, exactly (the contract's promise)
        )
        // Atomic write: no temp file left behind.
        assertNull(dir.listFiles()?.firstOrNull { it.name.endsWith(".tmp") })
        // The stored public point is the raw 65-byte uncompressed form the browser needs.
        val raw = Base64.getUrlDecoder().decode(first.publicKeyB64)
        assertEquals(65, raw.size)
        assertEquals(0x04, raw[0].toInt())
        // and it decodes to a key on the curve, i.e. the SPA can hand it straight to the API.
        assertEquals(
            first.publicKeyB64,
            Base64.getUrlEncoder().withoutPadding().encodeToString(VapidKeys.rawPoint(VapidKeys.decodePublicPoint(first.publicKeyB64))),
        )
    }

    @Test
    fun corruptIdentityRegeneratesInsteadOfDying() {
        val dir = tempDir()
        File(dir, "vapid.json").writeText("{\"privateKey\":\"notbase64!!\",\"publicKey\":\"junk\"}")
        val keys = VapidKeys.loadOrCreate(dir)
        assertNotEquals("", keys.publicKeyB64) // a fresh pair, quietly
        // and the regenerated one is self-consistent:
        keys.jwtFor("https://push.example.com/x")
    }

    @Test
    fun vapidJwtHasTheRfc8292StructureWithAFixedKey() {
        val dir = tempDir()
        File(dir, "vapid.json").writeText("{\"privateKey\":\"$fixedPrivate\",\"publicKey\":\"$fixedPublic\"}")
        val keys = VapidKeys.loadOrCreate(dir) // loads the fixed pair, not a new one
        assertEquals(fixedPublic, keys.publicKeyB64)
        val now = Instant.parse("2026-12-19T21:00:00Z")
        val jwt = keys.jwtFor("https://push.example.com:443/v1/pk/abcdef", now)

        val parts = jwt.split('.')
        assertEquals(3, parts.size)
        val decoder = Base64.getUrlDecoder()
        assertEquals("""{"alg":"ES256","typ":"JWT"}""", String(decoder.decode(parts[0])))
        val claims = LenientJson.parseToJsonElement(String(decoder.decode(parts[1]))).asObj()!!
        // aud is the endpoint ORIGIN: the explicit default :443 folds away.
        assertEquals("https://push.example.com", claims.str("aud"))
        assertEquals(VapidKeys.SUBJECT, claims.str("sub"))
        assertEquals("https://github.com/603Madison/SuperAwesomeMagicalWeather", claims.str("sub"))
        // An operator contact (SAMW_VAPID_SUBJECT) replaces it.
        val custom = keys.jwtFor("https://web.push.apple.com/abc", now, subject = "mailto:ops@example.org")
        val customClaims = LenientJson.parseToJsonElement(String(decoder.decode(custom.split('.')[1]))).asObj()!!
        assertEquals("mailto:ops@example.org", customClaims.str("sub"))
        assertEquals(now.epochSecond + VapidKeys.JWT_LIFETIME_SECONDS, claims.long("exp")!!)
        assertEquals(12L * 3_600, VapidKeys.JWT_LIFETIME_SECONDS) // the contract's 12 h

        // Signature: 64 raw bytes (r||s, each padded to 32), and it really verifies.
        val signature = decoder.decode(parts[2])
        assertEquals(64, signature.size)
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(VapidKeys.decodePublicPoint(fixedPublic))
        verifier.update("${parts[0]}.${parts[1]}".toByteArray())
        assertTrue("the raw64 signature must verify against the fixed public key", verifier.verify(derEncode(signature)))
    }

    @Test
    fun audKeepsNonDefaultPorts() {
        val dir = tempDir()
        File(dir, "vapid.json").writeText("{\"privateKey\":\"$fixedPrivate\",\"publicKey\":\"$fixedPublic\"}")
        val jwt = VapidKeys.loadOrCreate(dir).jwtFor("https://push.internal:8443/p/1")
        val claims = LenientJson.parseToJsonElement(String(Base64.getUrlDecoder().decode(jwt.split('.')[1]))).asObj()!!
        assertEquals("https://push.internal:8443", claims.str("aud"))
    }

    @Test
    fun endpointOriginCoversTheVapidaudCases() {
        assertEquals("https://push.example.com", VapidKeys.endpointOrigin("https://push.example.com/v1/abc"))
        assertEquals("https://push.example.com", VapidKeys.endpointOrigin("https://push.example.com:443/v1/abc"))
        assertEquals("https://push.example.com:8443", VapidKeys.endpointOrigin("https://Push.Example.COM:8443/v1"))
        // RFC 8292: aud is the endpoint's ORIGIN; the path is never part of it.
        assertEquals("http://localhost:8787", VapidKeys.endpointOrigin("http://localhost:8787/x"))
        assertNull(VapidKeys.endpointOrigin("not a url"))
        assertNull(VapidKeys.endpointOrigin("https:///no-host"))
    }

    @Test
    fun derSignatureConversionPadsAndStripsLikeJose() {
        // Real crypto first: a genuine DER ECDSA signature must convert to 64 raw bytes whose
        // halves match the DER integers (and verify — done in the JWT test above).
        val dir = tempDir()
        File(dir, "vapid.json").writeText("{\"privateKey\":\"$fixedPrivate\",\"publicKey\":\"$fixedPublic\"}")
        val keys = VapidKeys.loadOrCreate(dir)
        val raw = Base64.getUrlDecoder().decode(keys.jwtFor("https://push.example.com/p").split('.')[2])
        assertEquals(64, raw.size)
        assertTrue(raw.any { it != 0.toByte() })
        // Synthetic DER: SEQUENCE tag, 33-byte r (sign-byte prefixed) and a short 30-byte s must
        // both land right-aligned in their 32-byte slots.
        val r = ByteArray(32).also { it[0] = 1; it[31] = 2 }
        val s = ByteArray(30).also { it[0] = 3; it[29] = 4 }
        val content = byteArrayOf(0x02, 33.toByte(), 0) + r + byteArrayOf(0x02, 30.toByte()) + s // 2+33 + 2+30 = 67
        val der = byteArrayOf(0x30, content.size.toByte()) + content
        val converted = VapidKeys.derToRawSignature(der)
        assertEquals(64, converted.size)
        assertTrue(converted.copyOfRange(0, 32).contentEquals(r))
        assertTrue(converted.copyOfRange(32, 64).contentEquals(byteArrayOf(0, 0) + s))
        // Malformed sequences are refused, not mis-converted.
        runCatching { VapidKeys.derToRawSignature(byteArrayOf(0x30, 0x00)) }.also { assertTrue(it.isFailure) }
        runCatching { VapidKeys.derToRawSignature(byteArrayOf(0x04, 0x08, 0x02, 0x01, 0x05)) }.also { assertTrue(it.isFailure) }
    }

    /** raw64 → DER so Signature.verify can consume it: integers re-prefixed with a sign byte. */
    private fun derEncode(raw: ByteArray): ByteArray {
        fun integer(bytes: ByteArray): ByteArray {
            val magnitude = bytes.dropWhile { it == 0.toByte() }.toByteArray()
            val needsZero = magnitude.isEmpty() || magnitude[0].toInt() and 0x80 != 0
            val body = if (needsZero) byteArrayOf(0) + magnitude else magnitude
            return byteArrayOf(0x02, body.size.toByte()) + body
        }
        val content = integer(raw.copyOfRange(0, 32)) + integer(raw.copyOfRange(32, 64))
        return byteArrayOf(0x30, content.size.toByte()) + content // SEQUENCE tag
    }
}
