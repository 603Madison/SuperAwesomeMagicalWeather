package com.weather.server

import io.ktor.http.HttpStatusCode
import kotlinx.serialization.Serializable

/**
 * An error to answer with, in the format the contract fixes:
 * `{"error": "<code>", "message": "<human sentence>"}`. [message] is safe to show as it is.
 */
class ApiError(val status: HttpStatusCode, val code: String, message: String) : Exception(message) {
    companion object {
        fun badRequest(message: String) = ApiError(HttpStatusCode.BadRequest, "bad_request", message)
        fun noCoverage(message: String) = ApiError(HttpStatusCode.NotFound, "no_coverage", message)
        fun unauthorized(message: String) = ApiError(HttpStatusCode.Unauthorized, "unauthorized", message)
        fun upstream(message: String) = ApiError(HttpStatusCode.BadGateway, "upstream", message)
        fun upstreamTimeout(message: String) = ApiError(HttpStatusCode.GatewayTimeout, "upstream_timeout", message)
        fun tooManyRequests(message: String = "Too many requests from this address; try again shortly.") =
            ApiError(HttpStatusCode.TooManyRequests, "rate_limited", message)
        fun unavailable(code: String, message: String) = ApiError(HttpStatusCode.ServiceUnavailable, code, message)
    }
}

@Serializable
data class ErrorBody(val error: String, val message: String)
