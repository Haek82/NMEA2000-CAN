#pragma once
#include <Arduino.h>
#include <freertos/semphr.h>

static const int MAX_AIS_TARGETS = 50;
static const int MAX_ENGINES = 2;

struct GpsData {
    double lat = 0;
    double lon = 0;
    uint8_t fixQuality = 0;  // 0=none, 1=GPS, 2=DGPS, 3=PPS
    uint8_t sats = 0;
    double hdop = 99.9;
    uint16_t daysSince1970 = 0;
    double secondsSinceMidnight = 0;
    unsigned long lastUpdate = 0;
};

struct NavData {
    double cog = 0;       // degrees true
    double sog = 0;       // knots
    double stw = 0;       // knots
    double heading = 0;   // degrees
    bool headingTrue = false;
    double variation = 0; // magnetic variation
    unsigned long lastUpdate = 0;
};

struct DepthData {
    double depthBelow = 0;  // meters
    double offset = 0;      // transducer offset
    unsigned long lastUpdate = 0;
};

struct WindData {
    double apparentSpeed = 0;  // knots
    double apparentAngle = 0;  // degrees
    double trueSpeed = 0;
    double trueAngle = 0;
    unsigned long lastUpdate = 0;
};

struct WaterData {
    double temp = 0;  // celsius
    unsigned long lastUpdate = 0;
};

struct EngineData {
    bool active = false;
    uint8_t instance = 0;
    double rpm = 0;
    double coolantTemp = 0;  // celsius
    double oilPressure = 0;  // kPa
    double voltage = 0;      // volts
    double fuelRate = 0;     // L/h
    unsigned long lastUpdate = 0;
};

struct AisTarget {
    bool active = false;
    uint32_t mmsi = 0;
    char name[21] = {};
    char callsign[8] = {};
    uint8_t shipType = 0;
    double lat = 0;
    double lon = 0;
    double cog = 0;
    double sog = 0;
    double heading = 0;
    uint8_t navStatus = 0;
    bool classB = false;
    unsigned long lastUpdate = 0;
};

struct SystemStats {
    uint32_t pgnCount = 0;
    uint32_t n0183SentCount = 0;
    uint8_t tcpClients = 0;
    uint8_t wsClients = 0;
    unsigned long startTime = 0;
    bool sdMounted = false;
    char logFileName[32] = {};
    uint32_t logFileSize = 0;
};

struct DataStore {
    GpsData gps;
    NavData nav;
    DepthData depth;
    WindData wind;
    WaterData water;
    EngineData engines[MAX_ENGINES];
    AisTarget aisTargets[MAX_AIS_TARGETS];
    SystemStats stats;
    SemaphoreHandle_t mutex;

    void init() {
        mutex = xSemaphoreCreateMutex();
        stats.startTime = millis();
    }

    bool lock(TickType_t timeout = pdMS_TO_TICKS(50)) {
        return xSemaphoreTake(mutex, timeout) == pdTRUE;
    }

    void unlock() {
        xSemaphoreGive(mutex);
    }

    // Find or allocate AIS target slot
    int findAisSlot(uint32_t mmsi) {
        int freeSlot = -1;
        unsigned long oldest = ULONG_MAX;
        int oldestSlot = 0;
        for (int i = 0; i < MAX_AIS_TARGETS; i++) {
            if (aisTargets[i].mmsi == mmsi) return i;
            if (!aisTargets[i].active && freeSlot < 0) freeSlot = i;
            if (aisTargets[i].lastUpdate < oldest) {
                oldest = aisTargets[i].lastUpdate;
                oldestSlot = i;
            }
        }
        if (freeSlot >= 0) return freeSlot;
        return oldestSlot;  // evict oldest
    }

    int activeAisCount() {
        int count = 0;
        unsigned long now = millis();
        for (int i = 0; i < MAX_AIS_TARGETS; i++) {
            if (aisTargets[i].active && (now - aisTargets[i].lastUpdate) < 600000) {
                count++;
            }
        }
        return count;
    }

    String uptimeString() {
        unsigned long sec = (millis() - stats.startTime) / 1000;
        unsigned long h = sec / 3600;
        unsigned long m = (sec % 3600) / 60;
        char buf[16];
        snprintf(buf, sizeof(buf), "%luh %02lum", h, m);
        return String(buf);
    }
};

extern DataStore dataStore;
