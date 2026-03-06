#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>

void sdSetup();
void sdLoop();
void sdLogPgn(unsigned long pgn, uint8_t src, uint8_t priority, uint8_t len, const uint8_t* data);
void sdGetFilesJson(JsonArray& arr);
bool sdDeleteFile(const char* filename);
String sdGetCurrentFileName();
