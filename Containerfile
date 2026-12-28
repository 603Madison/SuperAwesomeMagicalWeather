# The SuperAwesomeMagicalWeather server, with its web app. Build from the repository root:
#   podman build -t superawesomemagicalweather .        (or: docker build -f Containerfile .)
# See README.md (and deploy/) for running it.

# The web app (built once, whatever platform the image is for).
FROM --platform=$BUILDPLATFORM docker.io/library/node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# The server (Java bytecode, so also built once).
FROM --platform=$BUILDPLATFORM docker.io/library/eclipse-temurin:25-jdk AS server
WORKDIR /src
# Leaves the Android/wear/desktop modules out of the build: they need the Android SDK.
ENV SAMW_SERVER_ONLY=1
COPY gradlew settings.gradle.kts build.gradle.kts gradle.properties ./
COPY gradle/ gradle/
# Only for the version number, which the whole project shares.
COPY app/build.gradle.kts app/
COPY server/ server/
COPY --from=web /src/web/dist web/dist
RUN --mount=type=cache,target=/root/.gradle ./gradlew --no-daemon -Dorg.gradle.jvmargs=-Xmx1g :server:installDist

FROM docker.io/library/eclipse-temurin:25-jre-alpine
RUN apk add --no-cache tini \
    && addgroup -S -g 1000 samw && adduser -S -D -H -u 1000 -G samw samw \
    && mkdir -p /data && chown samw:samw /data && chmod 700 /data
COPY --from=server /src/server/build/install/samw-server /opt/samw
# No accounts (docs/server-api.md). /data holds the one stored exception: the push identity
# (vapid.json) and opt-in notification subscriptions (subscriptions.json).
ENV SAMW_DATA_DIR=/data \
    SAMW_PORT=8080 \
    JAVA_OPTS="-XX:MaxRAMPercentage=75 -XX:+UseSerialGC"
USER samw
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO /dev/null http://127.0.0.1:8080/api/health || exit 1
LABEL org.opencontainers.image.title="SuperAwesomeMagicalWeather" \
      org.opencontainers.image.description="Your own weather server: the SuperAwesomeMagicalWeather web app over NOAA/NWS, with radar, alerts and air quality" \
      org.opencontainers.image.licenses="GPL-3.0-only"
ENTRYPOINT ["/sbin/tini", "--", "/opt/samw/bin/samw-server"]
