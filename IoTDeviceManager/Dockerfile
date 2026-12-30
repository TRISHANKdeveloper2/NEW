# Multi-stage production Dockerfile for IoTDeviceManager (single-origin Render Web Service)
# Stage 1: Build React SPA with Vite
FROM node:22-alpine AS web-build
WORKDIR /src/web
COPY src/Web/package.json src/Web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src/Web/ ./
RUN npm run build

# Stage 2: Build & publish ASP.NET Core 10 API
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api-build
WORKDIR /src
COPY src/Api/IoTDeviceManager.Api.csproj src/Api/
RUN dotnet restore src/Api/IoTDeviceManager.Api.csproj
COPY src/Api/ src/Api/
COPY --from=web-build /src/web/dist/ src/Api/wwwroot/
RUN dotnet publish src/Api/IoTDeviceManager.Api.csproj \
    -c Release \
    -o /app/publish \
    --no-restore \
    /p:UseAppHost=false

# Stage 3: Minimal non-root ASP.NET Core 10 runtime
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -r iotapp && useradd -r -g iotapp -d /app -s /sbin/nologin iotapp
WORKDIR /app
COPY --from=api-build --chown=iotapp:iotapp /app/publish ./

ENV ASPNETCORE_ENVIRONMENT=Production \
    DOTNET_EnableDiagnostics=0 \
    PORT=8080 \
    ASPNETCORE_URLS="" \
    ASPNETCORE_HTTP_PORTS=""

EXPOSE 8080
USER iotapp

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT:-8080}/health/live || exit 1

ENTRYPOINT ["dotnet", "IoTDeviceManager.Api.dll"]
