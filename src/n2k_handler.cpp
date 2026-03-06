// CAN pins must be defined before including NMEA2000 headers
#define ESP32_CAN_TX_PIN GPIO_NUM_26
#define ESP32_CAN_RX_PIN GPIO_NUM_27

#include "n2k_handler.h"
#include "data_store.h"
#include <NMEA2000_CAN.h>
#include <N2kMessages.h>

// PGNs we want to receive
static const unsigned long rxPGNs[] PROGMEM = {
    129025L, // Position Rapid Update
    129029L, // GNSS Position Data
    129026L, // COG & SOG Rapid Update
    127250L, // Vessel Heading
    128259L, // Speed, Water Referenced
    128267L, // Water Depth
    130306L, // Wind Data
    130310L, // Environmental Parameters (old)
    130311L, // Environmental Parameters
    127488L, // Engine Rapid
    127489L, // Engine Dynamic
    129038L, // AIS Class A Position Report
    129039L, // AIS Class B Position Report
    129794L, // AIS Class A Static Data
    129809L, // AIS Class B Static Data Part A
    129810L, // AIS Class B Static Data Part B
    126992L, // System Time
    127508L, // Battery Status
    0
};

static void handleN2kMsg(const tN2kMsg& msg) {
    if (!dataStore.lock()) return;
    dataStore.stats.pgnCount++;

    switch (msg.PGN) {
        case 129025L: { // Position Rapid Update
            double lat, lon;
            if (ParseN2kPGN129025(msg, lat, lon)) {
                dataStore.gps.lat = lat;
                dataStore.gps.lon = lon;
                dataStore.gps.lastUpdate = millis();
            }
            break;
        }
        case 129029L: { // GNSS Position Data
            unsigned char SID;
            uint16_t daysSince1970;
            double secondsSinceMidnight;
            double lat, lon, alt;
            tN2kGNSStype gnssType;
            tN2kGNSSmethod gnssMethod;
            unsigned char nSatellites;
            double hdop, pdop;
            double geoidalSeparation;
            unsigned char nRefStations;
            tN2kGNSStype refStationType;
            uint16_t refStationID;
            double ageOfCorrection;

            if (ParseN2kPGN129029(msg, SID, daysSince1970, secondsSinceMidnight,
                    lat, lon, alt, gnssType, gnssMethod, nSatellites, hdop, pdop,
                    geoidalSeparation, nRefStations, refStationType, refStationID,
                    ageOfCorrection)) {
                dataStore.gps.lat = lat;
                dataStore.gps.lon = lon;
                dataStore.gps.daysSince1970 = daysSince1970;
                dataStore.gps.secondsSinceMidnight = secondsSinceMidnight;
                dataStore.gps.sats = nSatellites;
                dataStore.gps.hdop = hdop;
                dataStore.gps.fixQuality = (uint8_t)gnssMethod;
                dataStore.gps.lastUpdate = millis();
            }
            break;
        }
        case 129026L: { // COG & SOG Rapid Update
            unsigned char SID;
            tN2kHeadingReference ref;
            double cog, sog;
            if (ParseN2kPGN129026(msg, SID, ref, cog, sog)) {
                dataStore.nav.cog = RadToDeg(cog);
                dataStore.nav.sog = msToKnots(sog);
                dataStore.nav.lastUpdate = millis();
            }
            break;
        }
        case 127250L: { // Vessel Heading
            unsigned char SID;
            double heading, deviation, variation;
            tN2kHeadingReference ref;
            if (ParseN2kHeading(msg, SID, heading, deviation, variation, ref)) {
                dataStore.nav.heading = RadToDeg(heading);
                dataStore.nav.headingTrue = (ref == N2khr_true);
                if (!N2kIsNA(variation)) {
                    dataStore.nav.variation = RadToDeg(variation);
                }
                dataStore.nav.lastUpdate = millis();
            }
            break;
        }
        case 128259L: { // Speed, Water Referenced
            unsigned char SID;
            double stw, ground;
            tN2kSpeedWaterReferenceType type;
            if (ParseN2kBoatSpeed(msg, SID, stw, ground, type)) {
                dataStore.nav.stw = msToKnots(stw);
                dataStore.nav.lastUpdate = millis();
            }
            break;
        }
        case 128267L: { // Water Depth
            unsigned char SID;
            double depth, offset;
            double range;
            if (ParseN2kWaterDepth(msg, SID, depth, offset, range)) {
                dataStore.depth.depthBelow = depth;
                dataStore.depth.offset = offset;
                dataStore.depth.lastUpdate = millis();
            }
            break;
        }
        case 130306L: { // Wind Data
            unsigned char SID;
            double windSpeed, windAngle;
            tN2kWindReference ref;
            if (ParseN2kWindSpeed(msg, SID, windSpeed, windAngle, ref)) {
                double speedKn = msToKnots(windSpeed);
                double angleDeg = RadToDeg(windAngle);
                if (ref == N2kWind_Apparent) {
                    dataStore.wind.apparentSpeed = speedKn;
                    dataStore.wind.apparentAngle = angleDeg;
                } else if (ref == N2kWind_True_boat || ref == N2kWind_True_water) {
                    dataStore.wind.trueSpeed = speedKn;
                    dataStore.wind.trueAngle = angleDeg;
                }
                dataStore.wind.lastUpdate = millis();
            }
            break;
        }
        case 130310L: // Environmental Parameters (old)
        case 130311L: { // Environmental Parameters
            unsigned char SID;
            double waterTemp, outsideAmbient, pressure;
            if (msg.PGN == 130310L) {
                tN2kTempSource tempSrc;
                tN2kPressureSource presSrc;
                // ParseN2kPGN130310 not always available; use generic
                if (ParseN2kOutsideEnvironmentalParameters(msg, SID, waterTemp, outsideAmbient, pressure)) {
                    if (!N2kIsNA(waterTemp)) {
                        dataStore.water.temp = KelvinToC(waterTemp);
                        dataStore.water.lastUpdate = millis();
                    }
                }
            }
            break;
        }
        case 127488L: { // Engine Rapid
            unsigned char instance;
            double rpm, boost, tilt;
            if (ParseN2kEngineParamRapid(msg, instance, rpm, boost, tilt)) {
                if (instance < MAX_ENGINES) {
                    dataStore.engines[instance].active = true;
                    dataStore.engines[instance].instance = instance;
                    dataStore.engines[instance].rpm = rpm;
                    dataStore.engines[instance].lastUpdate = millis();
                }
            }
            break;
        }
        case 127489L: { // Engine Dynamic
            unsigned char instance;
            double oilPressure, oilTemp, coolantTemp, altVoltage, fuelRate,
                   engineHours, coolantPressure, fuelPressure;
            int8_t discreteStatus1, discreteStatus2;
            if (ParseN2kEngineDynamicParam(msg, instance, oilPressure, oilTemp,
                    coolantTemp, altVoltage, fuelRate, engineHours,
                    coolantPressure, fuelPressure, discreteStatus1, discreteStatus2)) {
                if (instance < MAX_ENGINES) {
                    dataStore.engines[instance].active = true;
                    dataStore.engines[instance].instance = instance;
                    if (!N2kIsNA(coolantTemp)) dataStore.engines[instance].coolantTemp = KelvinToC(coolantTemp);
                    if (!N2kIsNA(oilPressure)) dataStore.engines[instance].oilPressure = oilPressure / 100000.0; // Pa to bar
                    if (!N2kIsNA(altVoltage)) dataStore.engines[instance].voltage = altVoltage;
                    if (!N2kIsNA(fuelRate)) dataStore.engines[instance].fuelRate = fuelRate * 3600.0 / 1000.0; // m3/s to L/h
                    dataStore.engines[instance].lastUpdate = millis();
                }
            }
            break;
        }
        case 129038L: { // AIS Class A Position Report
            uint8_t msgType;
            tN2kAISRepeat repeat;
            uint32_t mmsi;
            double lat, lon, accuracy;
            bool raim;
            uint8_t sec;
            double cog, sog, heading;
            double rateOfTurn;
            tN2kAISNavStatus navStatus;
            if (ParseN2kPGN129038(msg, msgType, repeat, mmsi, lat, lon,
                    accuracy, raim, sec, cog, sog, heading, rateOfTurn, navStatus)) {
                int idx = dataStore.findAisSlot(mmsi);
                AisTarget& t = dataStore.aisTargets[idx];
                t.active = true;
                t.mmsi = mmsi;
                t.lat = lat;
                t.lon = lon;
                t.cog = RadToDeg(cog);
                t.sog = msToKnots(sog);
                if (!N2kIsNA(heading)) t.heading = RadToDeg(heading);
                t.navStatus = (uint8_t)navStatus;
                t.classB = false;
                t.lastUpdate = millis();
            }
            break;
        }
        case 129039L: { // AIS Class B Position Report
            uint8_t msgType;
            tN2kAISRepeat repeat;
            uint32_t mmsi;
            double lat, lon, accuracy;
            bool raim;
            uint8_t sec;
            double cog, sog, heading;
            tN2kAISUnit unit;
            bool display, dsc, band, msg22, assigned;
            tN2kAISMode mode;
            bool state;
            if (ParseN2kPGN129039(msg, msgType, repeat, mmsi, lat, lon,
                    accuracy, raim, sec, cog, sog, heading, unit, display,
                    dsc, band, msg22, assigned, mode, state)) {
                int idx = dataStore.findAisSlot(mmsi);
                AisTarget& t = dataStore.aisTargets[idx];
                t.active = true;
                t.mmsi = mmsi;
                t.lat = lat;
                t.lon = lon;
                t.cog = RadToDeg(cog);
                t.sog = msToKnots(sog);
                if (!N2kIsNA(heading)) t.heading = RadToDeg(heading);
                t.classB = true;
                t.lastUpdate = millis();
            }
            break;
        }
        case 129794L: { // AIS Class A Static Data
            uint8_t msgType;
            tN2kAISRepeat repeat;
            uint32_t mmsi;
            uint32_t imo;
            char callsign[8];
            char name[21];
            uint8_t vesselType;
            double length, beam, posRefStbd, posRefBow;
            uint16_t etaDate;
            double etaTime, draught;
            char dest[21];
            tN2kAISVersion aisVersion;
            tN2kGNSStype gnssType;
            tN2kAISDTE dte;
            tN2kAISTransceiverInformation info;
            if (ParseN2kPGN129794(msg, msgType, repeat, mmsi, imo,
                    callsign, name, vesselType, length, beam,
                    posRefStbd, posRefBow, etaDate, etaTime, draught,
                    dest, aisVersion, gnssType, dte, info)) {
                int idx = dataStore.findAisSlot(mmsi);
                AisTarget& t = dataStore.aisTargets[idx];
                t.mmsi = mmsi;
                strncpy(t.name, name, sizeof(t.name) - 1);
                strncpy(t.callsign, callsign, sizeof(t.callsign) - 1);
                t.shipType = vesselType;
            }
            break;
        }
        case 129809L: // AIS Class B Static Data Part A
        case 129810L: { // AIS Class B Static Data Part B
            // Simplified: extract name from part A
            if (msg.PGN == 129809L) {
                uint8_t msgType;
                tN2kAISRepeat repeat;
                uint32_t mmsi;
                char name[21];
                if (ParseN2kPGN129809(msg, msgType, repeat, mmsi, name)) {
                    int idx = dataStore.findAisSlot(mmsi);
                    strncpy(dataStore.aisTargets[idx].name, name, sizeof(dataStore.aisTargets[idx].name) - 1);
                }
            }
            break;
        }
        case 127508L: { // Battery Status
            unsigned char instance;
            double voltage, current, temperature;
            unsigned char SID;
            if (ParseN2kBattery(msg, instance, voltage, current, temperature, SID)) {
                // Map battery to engine 0 voltage if no engine data
                if (instance == 0 && !N2kIsNA(voltage)) {
                    if (!dataStore.engines[0].active) {
                        dataStore.engines[0].voltage = voltage;
                    }
                }
            }
            break;
        }
    }
    dataStore.unlock();
}

void n2kSetup() {
    // CAN standby pin - pull LOW to enable transceiver
    pinMode(23, OUTPUT);
    digitalWrite(23, LOW);

    NMEA2000.SetProductInformation(
        "00000001",              // Serial
        100,                     // Product code
        "NMEA2000 WiFi GW",     // Model ID
        "1.0.0",                 // SW version
        "1.0.0"                  // Model version
    );
    NMEA2000.SetDeviceInformation(
        1,     // Unique number
        132,   // Device function = Analog to NMEA2000 Gateway
        25,    // Device class = Inter/Intranetwork Device
        2046   // Manufacturer code (generic)
    );

    NMEA2000.SetMode(tNMEA2000::N2km_ListenOnly);
    NMEA2000.SetMsgHandler(handleN2kMsg);
    NMEA2000.SetN2kCANReceiveFrameBufSize(250);
    NMEA2000.SetN2kCANMsgBufSize(8);
    NMEA2000.ExtendReceiveMessages(rxPGNs);
    NMEA2000.Open();
}

void n2kLoop() {
    NMEA2000.ParseMessages();
}

void n2kTask(void* param) {
    n2kSetup();
    for (;;) {
        n2kLoop();
        vTaskDelay(1);  // ~1ms yield
    }
}
