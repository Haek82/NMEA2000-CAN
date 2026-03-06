#include "nmea0183_gateway.h"
#include "data_store.h"
#include <WiFi.h>
#include <WiFiUdp.h>

static const uint16_t TCP_PORT = 10110;
static const uint16_t UDP_PORT = 10110;
static const int MAX_TCP_CLIENTS = 4;
static const IPAddress UDP_BROADCAST(192, 168, 4, 255);

static WiFiServer tcpServer(TCP_PORT);
static WiFiClient tcpClients[MAX_TCP_CLIENTS];
static WiFiUDP udp;

static unsigned long lastNavSend = 0;
static unsigned long lastEnvSend = 0;
static unsigned long lastEngineSend = 0;

// NMEA 0183 checksum
static uint8_t calcChecksum(const char* sentence) {
    uint8_t cs = 0;
    // Skip leading $ or !
    const char* p = sentence + 1;
    while (*p && *p != '*') {
        cs ^= *p;
        p++;
    }
    return cs;
}

static String addChecksum(const char* body) {
    uint8_t cs = calcChecksum(body);
    char buf[8];
    snprintf(buf, sizeof(buf), "*%02X\r\n", cs);
    return String(body) + buf;
}

static void sendToClients(const String& sentence) {
    // TCP clients
    for (int i = 0; i < MAX_TCP_CLIENTS; i++) {
        if (tcpClients[i] && tcpClients[i].connected()) {
            tcpClients[i].print(sentence);
        }
    }
    // UDP broadcast
    udp.beginPacket(UDP_BROADCAST, UDP_PORT);
    udp.print(sentence);
    udp.endPacket();

    if (dataStore.lock()) {
        dataStore.stats.n0183SentCount++;
        dataStore.unlock();
    }
}

// Format latitude for NMEA 0183 (DDMM.MMMM,N/S)
static String formatLat(double lat) {
    char ns = lat >= 0 ? 'N' : 'S';
    lat = fabs(lat);
    int deg = (int)lat;
    double min = (lat - deg) * 60.0;
    char buf[20];
    snprintf(buf, sizeof(buf), "%02d%07.4f,%c", deg, min, ns);
    return String(buf);
}

// Format longitude for NMEA 0183 (DDDMM.MMMM,E/W)
static String formatLon(double lon) {
    char ew = lon >= 0 ? 'E' : 'W';
    lon = fabs(lon);
    int deg = (int)lon;
    double min = (lon - deg) * 60.0;
    char buf[20];
    snprintf(buf, sizeof(buf), "%03d%07.4f,%c", deg, min, ew);
    return String(buf);
}

// Format time from seconds since midnight (HHMMSS.SS)
static String formatTime(double secSinceMidnight) {
    int h = (int)(secSinceMidnight / 3600);
    int m = (int)((secSinceMidnight - h * 3600) / 60);
    double s = secSinceMidnight - h * 3600 - m * 60;
    char buf[16];
    snprintf(buf, sizeof(buf), "%02d%02d%05.2f", h, m, s);
    return String(buf);
}

// Format date from days since 1970-01-01 (DDMMYY)
static String formatDate(uint16_t daysSince1970) {
    // Simple date calculation
    unsigned long days = daysSince1970;
    int year = 1970;
    while (true) {
        int daysInYear = ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) ? 366 : 365;
        if (days < (unsigned long)daysInYear) break;
        days -= daysInYear;
        year++;
    }
    static const int daysInMonth[] = {31,28,31,30,31,30,31,31,30,31,30,31};
    bool leap = ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0);
    int month = 0;
    for (month = 0; month < 12; month++) {
        int dim = daysInMonth[month];
        if (month == 1 && leap) dim = 29;
        if (days < (unsigned long)dim) break;
        days -= dim;
    }
    char buf[8];
    snprintf(buf, sizeof(buf), "%02lu%02d%02d", days + 1, month + 1, year % 100);
    return String(buf);
}

static void sendRMC() {
    // $GPRMC,time,status,lat,N,lon,E,sog,cog,date,var,E,mode*cs
    if (!dataStore.lock()) return;
    GpsData gps = dataStore.gps;
    NavData nav = dataStore.nav;
    dataStore.unlock();

    if (gps.lastUpdate == 0) return;

    String time = formatTime(gps.secondsSinceMidnight);
    String date = formatDate(gps.daysSince1970);
    String lat = formatLat(gps.lat);
    String lon = formatLon(gps.lon);

    char body[128];
    snprintf(body, sizeof(body), "$GPRMC,%s,A,%s,%s,%.1f,%.1f,%s,%.1f,%c,A",
        time.c_str(), lat.c_str(), lon.c_str(),
        nav.sog, nav.cog, date.c_str(),
        fabs(nav.variation), nav.variation >= 0 ? 'E' : 'W');
    sendToClients(addChecksum(body));
}

static void sendGGA() {
    if (!dataStore.lock()) return;
    GpsData gps = dataStore.gps;
    dataStore.unlock();

    if (gps.lastUpdate == 0) return;

    String time = formatTime(gps.secondsSinceMidnight);
    String lat = formatLat(gps.lat);
    String lon = formatLon(gps.lon);

    char body[128];
    snprintf(body, sizeof(body), "$GPGGA,%s,%s,%s,%d,%02d,%.1f,0.0,M,,M,,",
        time.c_str(), lat.c_str(), lon.c_str(),
        gps.fixQuality > 0 ? 1 : 0, gps.sats, gps.hdop);
    sendToClients(addChecksum(body));
}

static void sendVTG() {
    if (!dataStore.lock()) return;
    NavData nav = dataStore.nav;
    dataStore.unlock();

    if (nav.lastUpdate == 0) return;

    char body[80];
    snprintf(body, sizeof(body), "$GPVTG,%.1f,T,,M,%.1f,N,%.1f,K,A",
        nav.cog, nav.sog, nav.sog * 1.852);
    sendToClients(addChecksum(body));
}

static void sendHDG() {
    if (!dataStore.lock()) return;
    NavData nav = dataStore.nav;
    dataStore.unlock();

    if (nav.lastUpdate == 0) return;

    char body[60];
    snprintf(body, sizeof(body), "$HCHDG,%.1f,0.0,E,%.1f,%c",
        nav.heading, fabs(nav.variation), nav.variation >= 0 ? 'E' : 'W');
    sendToClients(addChecksum(body));
}

static void sendDPT() {
    if (!dataStore.lock()) return;
    DepthData depth = dataStore.depth;
    dataStore.unlock();

    if (depth.lastUpdate == 0) return;

    char body[40];
    snprintf(body, sizeof(body), "$SDDPT,%.1f,%.1f,", depth.depthBelow, depth.offset);
    sendToClients(addChecksum(body));
}

static void sendMWV() {
    if (!dataStore.lock()) return;
    WindData wind = dataStore.wind;
    dataStore.unlock();

    if (wind.lastUpdate == 0) return;

    // Apparent wind
    char body[60];
    snprintf(body, sizeof(body), "$WIMWV,%.1f,R,%.1f,N,A", wind.apparentAngle, wind.apparentSpeed);
    sendToClients(addChecksum(body));

    // True wind
    snprintf(body, sizeof(body), "$WIMWV,%.1f,T,%.1f,N,A", wind.trueAngle, wind.trueSpeed);
    sendToClients(addChecksum(body));
}

static void sendMTW() {
    if (!dataStore.lock()) return;
    WaterData water = dataStore.water;
    dataStore.unlock();

    if (water.lastUpdate == 0) return;

    char body[30];
    snprintf(body, sizeof(body), "$YXMTW,%.1f,C", water.temp);
    sendToClients(addChecksum(body));
}

static void sendRPM() {
    if (!dataStore.lock()) return;
    EngineData eng[MAX_ENGINES];
    memcpy(eng, dataStore.engines, sizeof(eng));
    dataStore.unlock();

    for (int i = 0; i < MAX_ENGINES; i++) {
        if (!eng[i].active || eng[i].lastUpdate == 0) continue;
        char body[40];
        snprintf(body, sizeof(body), "$ERRPM,E,%d,%.0f,,A", i + 1, eng[i].rpm);
        sendToClients(addChecksum(body));
    }
}

void gatewaySetup() {
    tcpServer.begin();
    tcpServer.setNoDelay(true);
    udp.begin(UDP_PORT);
}

void gatewayLoop() {
    // Accept new TCP clients
    if (tcpServer.hasClient()) {
        bool accepted = false;
        for (int i = 0; i < MAX_TCP_CLIENTS; i++) {
            if (!tcpClients[i] || !tcpClients[i].connected()) {
                tcpClients[i] = tcpServer.accept();
                tcpClients[i].setNoDelay(true);
                accepted = true;
                break;
            }
        }
        if (!accepted) {
            tcpServer.accept().stop();  // reject
        }
    }

    // Count connected clients
    uint8_t clientCount = 0;
    for (int i = 0; i < MAX_TCP_CLIENTS; i++) {
        if (tcpClients[i] && tcpClients[i].connected()) clientCount++;
    }
    if (dataStore.lock()) {
        dataStore.stats.tcpClients = clientCount;
        dataStore.unlock();
    }

    unsigned long now = millis();

    // Navigation sentences at 2 Hz
    if (now - lastNavSend >= 500) {
        lastNavSend = now;
        sendRMC();
        sendGGA();
        sendVTG();
        sendHDG();
    }

    // Environment at 1 Hz
    if (now - lastEnvSend >= 1000) {
        lastEnvSend = now;
        sendDPT();
        sendMWV();
        sendMTW();
    }

    // Engine at 1 Hz
    if (now - lastEngineSend >= 1000) {
        lastEngineSend = now;
        sendRPM();
    }
}
