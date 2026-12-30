/*
 * IoTDeviceManager — ESP32 / Wokwi Software-Only Reference Sketch
 *
 * SAFETY NOTICE:
 * - This sketch is for SOFTWARE / BENCH TESTING ONLY.
 * - Never wire directly to mains voltage or heavy pumps without proper
 *   contactors, overload relays, physical interlocks, and emergency stops.
 * - Provision a UNIQUE per-device MQTT username/password on your private broker.
 *   NEVER reuse the IoTDeviceManager server password on hardware!
 * - Use WiFiClientSecure + broker CA certificate in production (port 8883).
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

const char* WIFI_SSID       = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";

const char* MQTT_HOST       = "mqtt.your-domain.example";
const int   MQTT_PORT       = 8883;
const char* MQTT_CLIENT_ID  = "esp32-PUMP001";
const char* MQTT_USER       = "dev-pump001";
const char* MQTT_PASSWORD   = "REPLACE_WITH_UNIQUE_DEVICE_PASSWORD";

const char* DEVICE_ID       = "PUMP001";
const char* TOPIC_TELEMETRY = "devices/PUMP001/telemetry";
const char* TOPIC_STATUS    = "devices/PUMP001/status";
const char* TOPIC_COMMAND   = "devices/PUMP001/command";
const char* TOPIC_ACK       = "devices/PUMP001/ack";

// Replace with your private broker CA certificate PEM for TLS verification
const char* BROKER_CA_PEM = R"EOF(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_YOUR_CA_CERTIFICATE
-----END CERTIFICATE-----
)EOF";

WiFiClientSecure netClient;
PubSubClient mqtt(netClient);

String pumpStatus = "OFF";
unsigned long lastTelemetryMs = 0;

void publishAck(const char* commandId, const char* status) {
  StaticJsonDocument<256> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["commandId"] = commandId;
  doc["status"] = status;
  doc["pumpStatus"] = pumpStatus;
  char buf[256];
  serializeJson(doc, buf);
  // Non-retained ACK
  mqtt.publish(TOPIC_ACK, buf, false);
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  StaticJsonDocument<256> doc;
  if (deserializeJson(doc, payload, length) != DeserializationError::Ok) return;
  const char* targetId = doc["deviceId"] | "";
  if (strcmp(targetId, DEVICE_ID) != 0) return;

  const char* cmdId = doc["commandId"] | "";
  const char* cmd   = doc["command"] | "";

  // Enforce local firmware safety interlocks before acting!
  if (strcmp(cmd, "START") == 0) {
    pumpStatus = "ON";   // Bench-only virtual state
    publishAck(cmdId, "SUCCESS");
  } else if (strcmp(cmd, "STOP") == 0) {
    pumpStatus = "OFF";
    publishAck(cmdId, "SUCCESS");
  } else if (strcmp(cmd, "RESET_FAULT") == 0) {
    pumpStatus = "OFF";
    publishAck(cmdId, "SUCCESS");
  } else {
    publishAck(cmdId, "FAILED");
  }
}

void connectMqtt() {
  while (!mqtt.connected()) {
    const char* lwtPayload = "{\"deviceId\":\"PUMP001\",\"status\":\"OFFLINE\"}";
    if (mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASSWORD, TOPIC_STATUS, 1, true, lwtPayload)) {
      mqtt.publish(TOPIC_STATUS, "{\"deviceId\":\"PUMP001\",\"status\":\"ONLINE\"}", false);
      mqtt.subscribe(TOPIC_COMMAND, 1);
    } else {
      delay(3000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(300);

  netClient.setCACert(BROKER_CA_PEM);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
}

void loop() {
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();

  if (millis() - lastTelemetryMs > 10000) {
    lastTelemetryMs = millis();
    StaticJsonDocument<320> doc;
    doc["deviceId"] = DEVICE_ID;
    doc["pumpStatus"] = pumpStatus;
    doc["voltage"] = 230.0;
    doc["current"] = pumpStatus == "ON" ? 4.2 : 0.0;
    doc["pressure"] = pumpStatus == "ON" ? 2.5 : 0.0;
    doc["flowRate"] = pumpStatus == "ON" ? 25.0 : 0.0;
    doc["motorTemperature"] = 42.0;
    doc["waterLevel"] = 75.0;
    doc["faultCode"] = nullptr;

    char buf[320];
    serializeJson(doc, buf);
    // Publish live telemetry non-retained so stale readings never fake liveness
    mqtt.publish(TOPIC_TELEMETRY, buf, false);
  }
}
