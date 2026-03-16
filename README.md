# NMEA2000 WiFi Gateway

ESP32-based NMEA 2000 WiFi gateway running on the **LilyGo T-CAN485** board. Reads marine instrument data from the NMEA 2000 CAN bus, serves a live web dashboard, and acts as an NMEA 0183 gateway for chart plotters like Navionics.

```
NMEA2000 CAN Bus ──► T-CAN485 (ESP32) ──► WiFi AP "Boat_Gateway"
                         │
                         ├── Web Dashboard        http://192.168.4.1
                         ├── WebSocket             ws://192.168.4.1/ws
                         ├── TCP NMEA 0183         192.168.4.1:10110
                         ├── UDP NMEA 0183         broadcast :10110
                         └── SD Card Logging       Actisense RAW format
```

## Features

- **Live Web Dashboard** — 7-tab interface with instruments, AIS collision assessment, engine gauges, raw PGN viewer, NMEA 0183 log, SD card management, and system status
- **NMEA 0183 Gateway** — Converts NMEA 2000 PGNs to standard 0183 sentences over TCP and UDP for Navionics, OpenCPN, and other chart plotters
- **AIS with CPA/TCPA** — Decodes Class A and B AIS targets with collision risk assessment calculated in the browser
- **SD Card Logging** — Records raw PGN data in Actisense RAW format, compatible with CANboat and SignalK
- **Dual-Core Architecture** — CAN bus parsing on Core 0, WiFi and web on Core 1 for reliable performance

## Hardware

### LilyGo T-CAN485

| Component | Details |
|-----------|---------|
| MCU | ESP32 (240 MHz dual-core, 4MB flash, WiFi + BLE) |
| CAN Bus | SN65HVD230 transceiver, 250 kbps (NMEA 2000 standard) |
| RS-485 | On-board transceiver (unused in this firmware) |
| SD Card | Micro SD via SPI |
| LED | WS2812 RGB (status indicator) |
| Power | 5–12V input |
| USB | CH9102 USB-to-TTL for programming and serial monitor |

Purchase: https://lilygo.cc/products/t-can485

### Pin Map

| Function | GPIO | Notes |
|----------|------|-------|
| CAN TX | 26 | To CAN transceiver |
| CAN RX | 27 | From CAN transceiver |
| CAN Standby | 23 | LOW = active |
| SD MOSI | 15 | HSPI |
| SD MISO | 2 | HSPI |
| SD SCLK | 14 | HSPI |
| SD CS | 13 | HSPI |
| WS2812 LED | 4 | Status indicator |
| 5V Enable | 16 | HIGH = 5V rail on |

### NMEA 2000 Connection

Connect the T-CAN485 CAN-H and CAN-L terminals to your NMEA 2000 backbone. The board includes an on-board CAN transceiver so no external transceiver module is needed.

> **Note:** If the T-CAN485 is at the end of the NMEA 2000 backbone, ensure a 120Ω termination resistor is present. If it is a mid-backbone tap, do not add termination.

**Power:** The T-CAN485 can be powered from the NMEA 2000 bus (12V) via its VIN pin, or separately via USB.

## Getting Started

### Prerequisites

- [PlatformIO](https://platformio.org/) — install as a VS Code extension or standalone CLI
- USB cable for the T-CAN485 (USB-C or Micro-USB depending on board revision)
- Micro SD card (optional, for logging)

### Build and Flash

```bash
# Clone or download this project
cd NMEA2000-CAN

# Build firmware (also compresses web assets automatically)
pio run

# Upload firmware to the T-CAN485
pio run -t upload

# Upload the web dashboard to LittleFS
pio run -t uploadfs

# Open serial monitor
pio device monitor
```

The build script (`web/build.py`) automatically compresses `web/index.html` to `data/index.html.gz` before uploading.

### First Boot

1. Power the T-CAN485 and connect it to the NMEA 2000 backbone
2. The LED will turn **green** when the device is ready
3. Join the WiFi network **`Boat_Gateway`** from your phone, tablet, or laptop
4. Open **http://192.168.4.1** in a browser

### LED Status

| Color | Meaning |
|-------|---------|
| Green | Running normally, receiving CAN data |
| Orange | CAN bus active but no GPS data |
| Red | No CAN data received |
| Blue | Initializing |

## Connecting Navionics

Navionics Boating on iPad/iPhone can receive live instrument data over WiFi:

1. Connect the iPad to WiFi network **`Boat_Gateway`**
2. Open Navionics → **Settings** → **Connections**
3. Add a new TCP connection:
   - **Host:** `192.168.4.1`
   - **Port:** `10110`
4. Navionics will display live position, depth, wind, speed, and heading on the chart

The gateway also broadcasts on UDP port 10110 for apps that prefer UDP.

### Supported NMEA 0183 Sentences

| Sentence | Content | Rate |
|----------|---------|------|
| `$GPRMC` | Position, SOG, COG, date/time | 2 Hz |
| `$GPGGA` | GPS fix, satellites, HDOP | 2 Hz |
| `$GPVTG` | Course and speed over ground | 2 Hz |
| `$HCHDG` | Heading and magnetic variation | 2 Hz |
| `$SDDPT` | Depth below transducer | 1 Hz |
| `$WIMWV` | Wind speed and angle (apparent + true) | 1 Hz |
| `$YXMTW` | Water temperature | 1 Hz |
| `$ERRPM` | Engine RPM | 1 Hz |

### Compatible Apps

Any app that accepts NMEA 0183 over TCP or UDP will work:

- **Navionics Boating** (iOS/Android) — TCP 10110
- **OpenCPN** (desktop) — TCP or UDP 10110
- **SignalK** — TCP 10110
- **iSailor** — TCP 10110
- **Argo** — UDP 10110
- **SEAiq** — TCP 10110

## Web Dashboard

The dashboard runs in any modern browser and receives live data via WebSocket. All seven tabs mirror the original design mockup.

### Instruments
GPS position with fix quality, COG, SOG, STW, heading, depth, apparent wind (AWS/AWA), true wind (TWS/TWA), and water temperature. All values update at 4 Hz.

### AIS
Full AIS target list with CPA/TCPA collision assessment. Targets are color-coded by threat level:

| Level | Criteria | Color |
|-------|----------|-------|
| **DANGER** | CPA < 0.5 nm AND TCPA < 10 min | Red |
| **Warning** | CPA < 1.0 nm AND TCPA < 20 min | Orange |
| **Caution** | CPA < 2.0 nm AND TCPA < 30 min | Yellow |
| **Safe** | Outside all thresholds | Green |
| **Diverging** | TCPA < 0 (moving away) | Gray |

Expanded view shows position, navigation, relative bearing, closest approach details, bow crossing range/time, and aspect.

### Engine
RPM, coolant temperature, oil pressure, voltage, and fuel rate for up to 2 engines.

### Raw PGN
Live PGN monitor with filtering by category or PGN number. Shows timestamp, PGN, source address, priority, length, and raw data bytes.

### NMEA 0183
Live stream of 0183 sentences being sent to TCP/UDP clients. Color-coded by talker ID.

### SD Log
Manage log files on the SD card. Download or delete files directly from the browser. Active recording is indicated with a green badge.

### System
PGN count, sentence count, connected clients, uptime, free heap memory, and network configuration.

## Supported NMEA 2000 PGNs

| PGN | Name | Data |
|-----|------|------|
| 129025 | Position Rapid Update | Latitude, longitude |
| 129029 | GNSS Position Data | Full fix with satellites, HDOP, time |
| 129026 | COG & SOG Rapid Update | Course and speed over ground |
| 127250 | Vessel Heading | Heading, deviation, variation |
| 128259 | Speed, Water Referenced | Speed through water |
| 128267 | Water Depth | Depth below transducer, offset |
| 130306 | Wind Data | Apparent and true wind speed/angle |
| 130310 | Environmental Parameters | Water temperature |
| 127488 | Engine Parameters, Rapid | RPM |
| 127489 | Engine Parameters, Dynamic | Coolant, oil pressure, voltage, fuel rate |
| 129038 | AIS Class A Position Report | MMSI, position, COG, SOG, heading, nav status |
| 129039 | AIS Class B Position Report | MMSI, position, COG, SOG, heading |
| 129794 | AIS Class A Static Data | Ship name, type, callsign |
| 129809 | AIS Class B Static Data A | Ship name |
| 126992 | System Time | UTC date and time |
| 127508 | Battery Status | Voltage, current |

## Project Structure

```
NMEA2000-CAN/
├── platformio.ini                # Build config and library dependencies
├── README.md                     # This file
├── src/
│   ├── main.cpp                  # Entry point: WiFi AP, dual-core task setup
│   ├── data_store.h              # Thread-safe shared data structs
│   ├── n2k_handler.h             # NMEA2000 handler interface
│   ├── n2k_handler.cpp           # PGN parsing (runs on Core 0)
│   ├── nmea0183_gateway.h        # Gateway interface
│   ├── nmea0183_gateway.cpp      # N2K→0183 conversion, TCP+UDP server
│   ├── web_server.h              # Web server interface
│   ├── web_server.cpp            # HTTP server, WebSocket, REST API
│   ├── sd_logger.h               # SD logger interface
│   └── sd_logger.cpp             # SD card recording in Actisense format
├── web/
│   ├── index.html                # Dashboard (vanilla HTML/JS/CSS)
│   └── build.py                  # Gzip compression pre-build script
├── data/                         # LittleFS partition (auto-generated)
│   └── index.html.gz             # Compressed dashboard
└── dashboard-mockup.tsx          # Original React mockup (reference only)
```

## Architecture

### Dual-Core Design

| Core | Responsibility |
|------|---------------|
| Core 0 | NMEA2000 CAN message parsing (`n2kTask`) |
| Core 1 | WiFi AP, web server, WebSocket, TCP/UDP gateway, SD logging (`loop`) |

A FreeRTOS mutex protects the shared `DataStore` struct when accessed from both cores.

### Data Flow

```
CAN Bus → ESP32 TWAI Controller (GPIO 26/27)
       → NMEA2000 Library (PGN parsing)
       → DataStore (mutex-protected shared state)
       → WebSocket JSON (browser dashboard)
       → NMEA 0183 sentences (TCP/UDP for Navionics)
       → SD card (Actisense RAW log)
```

### WebSocket Protocol

The server pushes JSON messages to connected browsers:

```json
{"type":"nav","lat":60.169900,"lon":24.938400,"cog":245.3,"sog":7.2,"hdg":243.1,...}
```
```json
{"type":"ais","targets":[{"mmsi":230112233,"name":"PILOT 201","lat":60.1725,...}]}
```
```json
{"type":"status","pgns":48230,"n0183":127845,"tcpCli":2,"uptime":"4h 23m","heap":142380}
```

| Message | Rate | Content |
|---------|------|---------|
| `nav` | 4 Hz | All instrument data + engine |
| `ais` | 1 Hz | AIS target array |
| `status` | 0.5 Hz | System statistics |

## Configuration

### WiFi

Edit `src/main.cpp` to change the WiFi settings:

```cpp
static const char* AP_SSID = "Boat_Gateway";  // Network name
static const char* AP_PASS = "";               // Empty = open network
```

Set a password for security in busy anchorages:

```cpp
static const char* AP_PASS = "your_password";  // WPA2
```

### TCP/UDP Port

The default port 10110 is the standard for NMEA 0183 over IP. To change it, edit `src/nmea0183_gateway.cpp`:

```cpp
static const uint16_t TCP_PORT = 10110;
static const uint16_t UDP_PORT = 10110;
```

### Max Clients

```cpp
static const int MAX_TCP_CLIENTS = 4;   // TCP connections (nmea0183_gateway.cpp)
// WebSocket clients limited to 4      // (web_server.cpp, ESPAsyncWebServer default)
```

## SD Card Log Format

Logs are written in Actisense RAW format, one line per PGN:

```
timestamp,priority,pgn,source,dest,length,byte0,byte1,...
1234.567,2,129025,0,255,8,A0,B1,C2,D3,E4,F5,06,17
```

These files are compatible with:
- **CANboat** (`analyzer` tool)
- **SignalK** (import raw logs)
- **OpenSkipper**

Files can be downloaded from the SD Log tab in the web dashboard or by removing the SD card.

## Troubleshooting

### No CAN data (LED red)
- Check CAN-H and CAN-L wiring to the NMEA 2000 backbone
- Verify the backbone has proper termination (120Ω at each end)
- Ensure other devices on the bus are powered and transmitting
- Check serial monitor for error messages: `pio device monitor`

### Dashboard shows "Connecting..."
- Confirm your device is connected to the `Boat_Gateway` WiFi network
- Try navigating directly to `http://192.168.4.1`
- If the page loads but WebSocket fails, check that no firewall/VPN is blocking

### Navionics not receiving data
- Verify TCP connection settings: host `192.168.4.1`, port `10110`
- Check the System tab in the dashboard — TCP Clients should show 1+
- Try UDP mode if TCP doesn't work in your app

### SD card not detected
- Use a FAT32-formatted micro SD card (max 32GB recommended)
- Check that the card is fully inserted
- The SD Log tab will show "SD Not Available" if the card fails to mount

### Build errors
- Ensure PlatformIO is up to date: `pio upgrade`
- Clean and rebuild: `pio run -t clean && pio run`
- If library version conflicts occur, check `platformio.ini` for version pins

## Dependencies

| Library | Version | Purpose |
|---------|---------|---------|
| [NMEA2000](https://github.com/ttlappalainen/NMEA2000) | latest | NMEA 2000 protocol stack |
| [NMEA2000_esp32](https://github.com/ttlappalainen/NMEA2000_esp32) | ^1.0.3 | ESP32 CAN driver |
| [NMEA0183](https://github.com/ttlappalainen/NMEA0183) | ^1.10.1 | 0183 sentence formatting |
| [ESPAsyncWebServer](https://github.com/mathieucarbou/ESPAsyncWebServer) | ^3.6.0 | HTTP + WebSocket server |
| [ArduinoJson](https://github.com/bblanchon/ArduinoJson) | ^7.3.0 | JSON serialization |

## License

This project is provided as-is for personal and non-commercial marine use. NMEA 2000 is a trademark of the National Marine Electronics Association.

> **Disclaimer:** This device is an aid to navigation only. It does not replace proper lookout, seamanship, or compliance with COLREGS. CPA/TCPA calculations assume constant course and speed. Always maintain situational awareness.

## Related

- [NMEA2000 Auxiliary Display](https://github.com/Haek82/NMEA2000-Display) — T-Display-S3 Touch wireless cockpit display that connects to this gateway
