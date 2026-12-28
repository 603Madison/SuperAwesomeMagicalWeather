package com.weather.server

import java.io.File
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import java.time.Instant
import java.util.Base64
import org.slf4j.LoggerFactory

/**
 * The VAPID identity for Web Push (docs/server-api.md "Notifications"). One P-256 key pair per
 * server, generated once into `$SAMW_DATA_DIR/vapid.json` (owner-only mode, atomic rewrite). The
 * public key goes to browsers as a base64url raw uncompressed point (`applicationServerKey`);
 * each push is authorized with a short ES256 JWT, RFC 8292.
 */
class VapidKeys private constructor(
    private val privateKey: ECPrivateKey,
    val publicKeyB64: String,
) {
    /**
     * A VAPID assertion for one push service: header `{alg,typ}`, claims `{aud, sub, exp}` with
     * `aud` the endpoint's origin, `sub` the operator contact ([subject], SAMW_VAPID_SUBJECT) and `exp` twelve hours out, signed
     * ES256. The JVM's SHA256withECDSA emits a DER sequence; JWS wants the fixed-width raw
     * `r||s`, so the signature is converted by [derToRawSignature].
     */
    fun jwtFor(endpoint: String, now: Instant = Instant.now(), subject: String = SUBJECT): String {
        val aud = endpointOrigin(endpoint) ?: throw IllegalStateException("Push endpoint has no readable origin")
        val header = encodeUrl(BASE64_URL_JSON_HEADER)
        val claims = encodeUrl(
            buildString {
                append("{\"aud\":").append(jsonString(aud))
                append(",\"exp\":").append(now.epochSecond + JWT_LIFETIME_SECONDS)
                append(",\"sub\":").append(jsonString(subject))
                append('}')
            }.toByteArray(),
        )
        val signingInput = "$header.$claims"
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(privateKey)
            update(signingInput.toByteArray())
            sign()
        }
        return "$signingInput.${encodeUrl(derToRawSignature(der))}"
    }

    companion object {
        const val JWT_LIFETIME_SECONDS = 12L * 3_600
        /** The default contact; Apple's push service refuses `mailto:` addresses at localhost. */
        const val SUBJECT = ServerConfig.DEFAULT_VAPID_SUBJECT
        private val BASE64_URL_JSON_HEADER = """{"alg":"ES256","typ":"JWT"}""".toByteArray()
        private val log = LoggerFactory.getLogger("samw")

        /** Load `$dataDir/vapid.json`, generating and persisting a fresh pair when absent or corrupt. */
        fun loadOrCreate(dataDir: File): VapidKeys {
            val file = File(dataDir, "vapid.json")
            readExisting(file)?.let { return it }
            val generator = KeyPairGenerator.getInstance("EC")
            generator.initialize(ECGenParameterSpec("secp256r1"))
            val pair = generator.generateKeyPair()
            val privateB64 = Base64.getEncoder().encodeToString(pair.private.encoded)
            val publicB64 = encodeUrl(rawPoint(pair.public as ECPublicKey))
            // Key first, owner-only, atomic: a half-written file never carries a usable secret.
            writeAtomically(file, "{\"privateKey\":\"$privateB64\",\"publicKey\":\"$publicB64\"}")
            return VapidKeys(pair.private as ECPrivateKey, publicB64)
        }

        /**
         * The raw uncompressed point (`0x04 || X || Y`, 65 bytes) `applicationServerKey` expects:
         * the JDK gives affine BigIntegers, so sign bytes are trimmed and each side padded to 32.
         */
        internal fun rawPoint(publicKey: ECPublicKey): ByteArray =
            byteArrayOf(0x04) + publicKey.w.affineX.to32Bytes() + publicKey.w.affineY.to32Bytes()

        private fun BigInteger.to32Bytes(): ByteArray {
            val magnitude = toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
            require(magnitude.size <= 32) { "coordinate wider than the curve" }
            return ByteArray(32 - magnitude.size) + magnitude
        }

        private fun readExisting(file: File): VapidKeys? {
            if (!file.isFile) return null
            val json = runCatching { LenientJson.parseToJsonElement(file.readText()).asObj() }.getOrNull()
            val privateB64 = json?.str("privateKey")
            val publicB64 = json?.str("publicKey")
            if (privateB64.isNullOrBlank() || publicB64.isNullOrBlank()) {
                log.warn("vapid.json could not be read; generating a fresh VAPID identity")
                return null
            }
            // A tampered/truncated file must not half-load: both halves are exercised here.
            return runCatching {
                val keys = VapidKeys(privateKey(Base64.getMimeDecoder().decode(privateB64)), publicB64)
                // Touch the public point too, so a corrupt one fails the load, not the first push.
                decodePublicPoint(publicB64)
                keys
            }.getOrElse {
                log.warn("vapid.json held an unusable key pair; generating a fresh VAPID identity")
                null
            }
        }

        private fun privateKey(der: ByteArray): ECPrivateKey =
            KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(der)) as ECPrivateKey

        /** Curve parameters for the VAPID curve, straight from the platform's secp256r1. */
        internal fun ecParams(): ECParameterSpec {
            val parameters = AlgorithmParameters.getInstance("EC")
            parameters.init(ECGenParameterSpec("secp256r1"))
            return parameters.getParameterSpec(ECParameterSpec::class.java)
        }

        /** Rebuild a public key from its stored base64url raw point (the self-check and tests). */
        fun decodePublicPoint(publicKeyB64: String): ECPublicKey {
            val bytes = Base64.getUrlDecoder().decode(publicKeyB64)
            require(bytes.size == 65 && bytes[0].toInt() == 0x04) { "not an uncompressed P-256 point" }
            val point = ECPoint(BigInteger(1, bytes.copyOfRange(1, 33)), BigInteger(1, bytes.copyOfRange(33, 65)))
            return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, ecParams())) as ECPublicKey
        }

        /**
         * DER `SEQUENCE { INTEGER r, INTEGER s }` → the JWS 64-byte raw signature: each integer
         * stripped of leading zero sign bytes and left-padded to 32 (RFC 7515 §4.1.4). P-256
         * DER signatures are always 70–72 bytes with short-form lengths.
         */
        internal fun derToRawSignature(der: ByteArray): ByteArray {
            fun fail(): Nothing = throw IllegalStateException("ECDSA signature was not a well-formed DER sequence")
            if (der.size < 8 || der[0].toInt() != 0x30) fail() // 0x30: DER SEQUENCE tag, not 0x04
            if ((der[1].toInt() and 0xFF) != der.size - 2) fail()
            var offset = 2
            fun integer(): ByteArray {
                if (offset + 2 > der.size || der[offset].toInt() != 0x02) fail()
                val length = der[offset + 1].toInt() and 0xFF
                if (length == 0 || length > der.size - offset - 2) fail()
                val value = der.copyOfRange(offset + 2, offset + 2 + length)
                offset += 2 + length
                return value
            }
            val signature = pad32(integer()) + pad32(integer())
            if (offset != der.size) fail()
            return signature
        }

        private fun pad32(value: ByteArray): ByteArray {
            val magnitude = value.dropWhile { it == 0.toByte() }.toByteArray()
            require(magnitude.size <= 32) { "signature integer wider than P-256" }
            return ByteArray(32 - magnitude.size) + magnitude
        }

        /** The VAPID `aud`: the endpoint's origin, scheme://host with any non-default port. */
        internal fun endpointOrigin(url: String): String? = runCatching {
            val uri = java.net.URI(url.trim())
            val scheme = uri.scheme?.lowercase() ?: return null
            val host = uri.host?.lowercase() ?: return null
            val port = uri.port
            if (port > 0 && port != defaultPort(scheme)) "$scheme://$host:$port" else "$scheme://$host"
        }.getOrNull()

        private fun defaultPort(scheme: String): Int = when (scheme) {
            "https" -> 443
            "http" -> 80
            else -> -1
        }

        private fun jsonString(value: String): String = buildString {
            append('"')
            for (c in value) {
                if (c == '"' || c == '\\') append('\\')
                append(c)
            }
            append('"')
        }

        private fun encodeUrl(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
}
