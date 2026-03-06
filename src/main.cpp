#include <Arduino.h>
#include <WiFi.h>
#include "data_store.h"
#include "n2k_handler.h"
#include "nmea0183_gateway.h"
#include "web_server.h"
#include "sd_logger.h"

// WiFi AP settings
static const char* AP_SSID = "Boat_Gateway";
static const char* AP_PASS = "";  // Open network; set password for security

// T-CAN485 pins
static const int PIN_CAN_SE = 23;   // CAN standby - LOW to enable
static const int PIN_5V_EN  = 16;   // 5V power enable
static const int PIN_LED    = 4;    // WS2812 RGB LED

DataStore dataStore;

// Simple LED status using WS2812 (single pixel via RMT)
#include <driver/rmt.h>

static void setLedColor(uint8_t r, uint8_t g, uint8_t b) {
    // Simple NeoPixel bit-bang for single LED status
    // For production, use Adafruit_NeoPixel library
    // Here we use a simplified approach
    static bool initialized = false;
    if (!initialized) {
        pinMode(PIN_LED, OUTPUT);
        initialized = true;
    }
    // WS2812 requires precise timing; for a basic indicator,
    // we'll just use the pin as a digital output (on/off)
    digitalWrite(PIN_LED, (r > 0 || g > 0 || b > 0) ? HIGH : LOW);
}

void setup() {
    Serial.begin(115200);
    delay(500);
    Serial.println("\n=== NMEA2000 WiFi Gateway ===");
    Serial.println("Board: LilyGo T-CAN485");

    // Enable 5V rail
    pinMode(PIN_5V_EN, OUTPUT);
    digitalWrite(PIN_5V_EN, HIGH);

    // CAN standby - pull LOW to activate transceiver
    pinMode(PIN_CAN_SE, OUTPUT);
    digitalWrite(PIN_CAN_SE, LOW);

    // Initialize data store
    dataStore.init();

    // LED on during init
    setLedColor(0, 0, 50);

    // Initialize SD card
    sdSetup();

    // Start WiFi Access Point
    WiFi.mode(WIFI_AP);
    WiFi.softAP(AP_SSID, AP_PASS);
    delay(100);  // Wait for AP to start
    IPAddress ip = WiFi.softAPIP();
    Serial.printf("[WiFi] AP started: %s\n", AP_SSID);
    Serial.printf("[WiFi] IP: %s\n", ip.toString().c_str());

    // Start NMEA 0183 TCP/UDP gateway
    gatewaySetup();
    Serial.println("[GW] TCP+UDP gateway on port 10110");

    // Start web server + WebSocket
    webSetup();

    // Start NMEA2000 handler on Core 0
    xTaskCreatePinnedToCore(
        n2kTask,       // Task function
        "N2K",         // Name
        8192,          // Stack size
        NULL,          // Parameters
        1,             // Priority
        NULL,          // Task handle
        0              // Core 0
    );
    Serial.println("[N2K] Handler started on Core 0");

    // LED green = ready
    setLedColor(0, 50, 0);
    Serial.println("[SYS] Ready!");
}

void loop() {
    // Main loop runs on Core 1
    gatewayLoop();
    webLoop();
    sdLoop();

    // Watchdog: check if we're receiving CAN data
    static unsigned long lastCanCheck = 0;
    if (millis() - lastCanCheck > 5000) {
        lastCanCheck = millis();

        if (dataStore.lock()) {
            unsigned long gpsAge = millis() - dataStore.gps.lastUpdate;
            uint32_t pgnCount = dataStore.stats.pgnCount;
            dataStore.unlock();

            if (pgnCount == 0) {
                setLedColor(50, 0, 0);  // Red: no CAN data
            } else if (gpsAge > 10000) {
                setLedColor(50, 30, 0);  // Orange: CAN active but no GPS
            } else {
                setLedColor(0, 50, 0);   // Green: all good
            }
        }

        // Print status
        Serial.printf("[SYS] Heap: %d | PGNs: %lu | Clients: TCP=%d WS=%d | AIS=%d\n",
            ESP.getFreeHeap(),
            dataStore.stats.pgnCount,
            dataStore.stats.tcpClients,
            dataStore.stats.wsClients,
            dataStore.activeAisCount());
    }

    delay(1);  // Yield to FreeRTOS
}
