#include "sd_logger.h"
#include "data_store.h"
#include <SD.h>
#include <SPI.h>

// T-CAN485 SD card pins
static const int SD_CS   = 13;
static const int SD_MOSI = 15;
static const int SD_MISO = 2;
static const int SD_SCLK = 14;

static File logFile;
static bool sdReady = false;
static char currentFileName[32] = {};
static uint32_t logLineCount = 0;

static SPIClass sdSPI(HSPI);

void sdSetup() {
    sdSPI.begin(SD_SCLK, SD_MISO, SD_MOSI, SD_CS);

    if (!SD.begin(SD_CS, sdSPI)) {
        Serial.println("[SD] Card mount failed");
        sdReady = false;
        return;
    }

    sdReady = true;
    Serial.printf("[SD] Card mounted, size: %lluMB\n", SD.cardSize() / (1024 * 1024));

    if (dataStore.lock()) {
        dataStore.stats.sdMounted = true;
        dataStore.unlock();
    }

    // Create log file with timestamp-like name
    // Since we may not have GPS time at boot, use a sequential name
    int fileNum = 1;
    while (true) {
        snprintf(currentFileName, sizeof(currentFileName), "/log_%03d.raw", fileNum);
        if (!SD.exists(currentFileName)) break;
        fileNum++;
    }

    logFile = SD.open(currentFileName, FILE_WRITE);
    if (logFile) {
        Serial.printf("[SD] Logging to %s\n", currentFileName);
        if (dataStore.lock()) {
            strncpy(dataStore.stats.logFileName, currentFileName + 1, sizeof(dataStore.stats.logFileName) - 1);
            dataStore.unlock();
        }
    } else {
        Serial.println("[SD] Failed to open log file");
    }
}

void sdLogPgn(unsigned long pgn, uint8_t src, uint8_t priority, uint8_t len, const uint8_t* data) {
    if (!sdReady || !logFile) return;

    // Actisense RAW format: timestamp,priority,pgn,src,dst,len,data_bytes
    unsigned long ms = millis();
    char line[128];
    int pos = snprintf(line, sizeof(line), "%lu.%03lu,%d,%lu,%d,255,%d",
        ms / 1000, ms % 1000, priority, pgn, src, len);

    for (int i = 0; i < len && i < 8; i++) {
        pos += snprintf(line + pos, sizeof(line) - pos, ",%02X", data[i]);
    }
    pos += snprintf(line + pos, sizeof(line) - pos, "\n");

    logFile.write((const uint8_t*)line, pos);
    logLineCount++;

    // Flush every 100 lines
    if (logLineCount % 100 == 0) {
        logFile.flush();
        if (dataStore.lock()) {
            dataStore.stats.logFileSize = logFile.size();
            dataStore.unlock();
        }
    }
}

void sdLoop() {
    // Periodic flush every 5 seconds
    static unsigned long lastFlush = 0;
    if (sdReady && logFile && millis() - lastFlush > 5000) {
        lastFlush = millis();
        logFile.flush();
        if (dataStore.lock()) {
            dataStore.stats.logFileSize = logFile.size();
            dataStore.unlock();
        }
    }
}

void sdGetFilesJson(JsonArray& arr) {
    if (!sdReady) return;

    File root = SD.open("/");
    if (!root) return;

    File file = root.openNextFile();
    while (file) {
        if (!file.isDirectory() && String(file.name()).endsWith(".raw")) {
            JsonObject obj = arr.add<JsonObject>();
            obj["name"] = String(file.name());
            obj["size"] = file.size();
            obj["active"] = (String("/") + file.name() == String(currentFileName));
        }
        file = root.openNextFile();
    }
}

bool sdDeleteFile(const char* filename) {
    if (!sdReady) return false;
    // Don't delete active log
    if (String("/") + filename == String(currentFileName)) return false;
    String path = String("/") + filename;
    return SD.remove(path.c_str());
}

String sdGetCurrentFileName() {
    return String(currentFileName);
}
