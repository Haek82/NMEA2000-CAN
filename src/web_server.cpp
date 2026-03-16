#include "web_server.h"
#include "data_store.h"
#include "sd_logger.h"
#include <WiFi.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include <LittleFS.h>
#include <SD.h>

static AsyncWebServer server(80);
static AsyncWebSocket ws("/ws");

static unsigned long lastWsBroadcast = 0;
static unsigned long lastAisBroadcast = 0;

// Build navigation JSON
static String buildNavJson() {
    JsonDocument doc;
    if (!dataStore.lock()) return "{}";

    doc["type"] = "nav";
    doc["lat"] = serialized(String(dataStore.gps.lat, 6));
    doc["lon"] = serialized(String(dataStore.gps.lon, 6));
    doc["fix"] = dataStore.gps.fixQuality;
    doc["sats"] = dataStore.gps.sats;
    doc["hdop"] = serialized(String(dataStore.gps.hdop, 1));
    doc["cog"] = serialized(String(dataStore.nav.cog, 1));
    doc["sog"] = serialized(String(dataStore.nav.sog, 1));
    doc["stw"] = serialized(String(dataStore.nav.stw, 1));
    doc["hdg"] = serialized(String(dataStore.nav.heading, 1));
    doc["hdgTrue"] = dataStore.nav.headingTrue;
    doc["depth"] = serialized(String(dataStore.depth.depthBelow, 1));
    doc["depthOff"] = serialized(String(dataStore.depth.offset, 1));
    doc["aws"] = serialized(String(dataStore.wind.apparentSpeed, 1));
    doc["awa"] = serialized(String(dataStore.wind.apparentAngle, 0));
    doc["tws"] = serialized(String(dataStore.wind.trueSpeed, 1));
    doc["twa"] = serialized(String(dataStore.wind.trueAngle, 0));
    doc["wTemp"] = serialized(String(dataStore.water.temp, 1));

    // Engine data
    JsonArray engines = doc["eng"].to<JsonArray>();
    for (int i = 0; i < MAX_ENGINES; i++) {
        if (dataStore.engines[i].active) {
            JsonObject e = engines.add<JsonObject>();
            e["id"] = i;
            e["rpm"] = (int)dataStore.engines[i].rpm;
            e["cool"] = serialized(String(dataStore.engines[i].coolantTemp, 0));
            e["oil"] = serialized(String(dataStore.engines[i].oilPressure, 1));
            e["volt"] = serialized(String(dataStore.engines[i].voltage, 1));
            e["fuel"] = serialized(String(dataStore.engines[i].fuelRate, 1));
        }
    }

    dataStore.unlock();

    String output;
    serializeJson(doc, output);
    return output;
}

// Build AIS targets JSON
static String buildAisJson() {
    JsonDocument doc;
    if (!dataStore.lock()) return "{}";

    doc["type"] = "ais";
    JsonArray targets = doc["targets"].to<JsonArray>();
    unsigned long now = millis();

    for (int i = 0; i < MAX_AIS_TARGETS; i++) {
        AisTarget& t = dataStore.aisTargets[i];
        if (!t.active || (now - t.lastUpdate) > 600000) continue;

        JsonObject o = targets.add<JsonObject>();
        o["mmsi"] = t.mmsi;
        o["name"] = t.name;
        o["type"] = t.shipType;
        o["lat"] = serialized(String(t.lat, 6));
        o["lon"] = serialized(String(t.lon, 6));
        o["cog"] = serialized(String(t.cog, 1));
        o["sog"] = serialized(String(t.sog, 1));
        o["hdg"] = serialized(String(t.heading, 1));
        o["status"] = t.navStatus;
        o["classB"] = t.classB;
        o["age"] = (now - t.lastUpdate) / 1000;
    }

    dataStore.unlock();

    String output;
    serializeJson(doc, output);
    return output;
}

// Build status JSON
static String buildStatusJson() {
    JsonDocument doc;
    if (!dataStore.lock()) return "{}";

    doc["type"] = "status";
    doc["pgns"] = dataStore.stats.pgnCount;
    doc["n0183"] = dataStore.stats.n0183SentCount;
    doc["tcpCli"] = dataStore.stats.tcpClients;
    doc["wsCli"] = dataStore.stats.wsClients;
    doc["uptime"] = dataStore.uptimeString();
    doc["heap"] = ESP.getFreeHeap();
    doc["sd"] = dataStore.stats.sdMounted;
    doc["logFile"] = dataStore.stats.logFileName;
    doc["logSize"] = dataStore.stats.logFileSize;
    doc["aisCount"] = dataStore.activeAisCount();

    dataStore.unlock();
    String output;
    serializeJson(doc, output);
    return output;
}

static void onWsEvent(AsyncWebSocket* server, AsyncWebSocketClient* client,
                       AwsEventType type, void* arg, uint8_t* data, size_t len) {
    if (type == WS_EVT_CONNECT) {
        Serial.printf("[WS] Client #%u connected from %s\n", client->id(),
            client->remoteIP().toString().c_str());
        // Send initial full state
        client->text(buildNavJson());
        client->text(buildAisJson());
        client->text(buildStatusJson());
    } else if (type == WS_EVT_DISCONNECT) {
        Serial.printf("[WS] Client #%u disconnected\n", client->id());
    }
}

void webSetup() {
    // Initialize LittleFS for serving web files
    if (!LittleFS.begin(true)) {
        Serial.println("[WEB] LittleFS mount failed");
    }

    // Serve the dashboard
    server.on("/", HTTP_GET, [](AsyncWebServerRequest* request) {
        // Try to serve from LittleFS first
        if (LittleFS.exists("/index.html.gz")) {
            AsyncWebServerResponse* response = request->beginResponse(LittleFS, "/index.html.gz", "text/html");
            response->addHeader("Content-Encoding", "gzip");
            request->send(response);
        } else if (LittleFS.exists("/index.html")) {
            request->send(LittleFS, "/index.html", "text/html");
        } else {
            request->send(200, "text/html",
                "<html><body style='background:#0f172a;color:#fff;font-family:sans-serif;text-align:center;padding-top:100px'>"
                "<h1>NMEA2000 WiFi Gateway</h1><p>Dashboard not uploaded. Run: pio run -t uploadfs</p></body></html>");
        }
    });

    // REST API for SD card files
    server.on("/api/sd/files", HTTP_GET, [](AsyncWebServerRequest* request) {
        JsonDocument doc;
        JsonArray arr = doc.to<JsonArray>();
        sdGetFilesJson(arr);
        String output;
        serializeJson(doc, output);
        request->send(200, "application/json", output);
    });

    server.on("/api/sd/delete", HTTP_GET, [](AsyncWebServerRequest* request) {
        if (request->hasParam("file")) {
            String filename = request->getParam("file")->value();
            if (sdDeleteFile(filename.c_str())) {
                request->send(200, "application/json", "{\"ok\":true}");
            } else {
                request->send(400, "application/json", "{\"ok\":false,\"error\":\"Cannot delete\"}");
            }
        } else {
            request->send(400, "application/json", "{\"ok\":false,\"error\":\"No file param\"}");
        }
    });

    // SD file download
    server.on("/api/sd/download", HTTP_GET, [](AsyncWebServerRequest* request) {
        if (!request->hasParam("file")) {
            request->send(400, "text/plain", "No file param");
            return;
        }
        String filename = "/" + request->getParam("file")->value();
        if (SD.exists(filename.c_str())) {
            request->send(SD, filename.c_str(), "application/octet-stream");
        } else {
            request->send(404, "text/plain", "File not found");
        }
    });

    // JSON data endpoint (for non-WebSocket clients)
    server.on("/api/data", HTTP_GET, [](AsyncWebServerRequest* request) {
        request->send(200, "application/json", buildNavJson());
    });

    // WebSocket
    ws.onEvent(onWsEvent);
    server.addHandler(&ws);

    server.begin();
    Serial.println("[WEB] Server started on port 80");
}

void webLoop() {
    // Cleanup disconnected WebSocket clients
    ws.cleanupClients();

    // Update WS client count
    if (dataStore.lock()) {
        dataStore.stats.wsClients = ws.count();
        dataStore.unlock();
    }

    unsigned long now = millis();

    // Broadcast nav data at ~4 Hz
    if (now - lastWsBroadcast >= 250 && ws.count() > 0) {
        lastWsBroadcast = now;
        ws.textAll(buildNavJson());

        // Status every 2 seconds
        static unsigned long lastStatus = 0;
        if (now - lastStatus >= 2000) {
            lastStatus = now;
            ws.textAll(buildStatusJson());
        }
    }

    // AIS data at ~1 Hz
    if (now - lastAisBroadcast >= 1000 && ws.count() > 0) {
        lastAisBroadcast = now;
        ws.textAll(buildAisJson());
    }
}
