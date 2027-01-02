// Lane assist TABLE DEMO. The phone sends a wheel angle over Bluetooth; a hobby servo turns the
// small printed wheel. For a table only: never fit this to a car.
//
// Board: any ESP32 DevKit with Bluetooth ("ESP32 Dev Module" in the Arduino IDE). No extra libraries.
// Servo signal on GPIO13. The servo's + and - go to the 5 V charger, not to the ESP32's pins.
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>

// ---- change these to suit your servo ----
const int   SERVO_PIN  = 13;
const float US_PER_DEG = 11.1;   // pulse change per servo degree. If the wheel turns too far or not enough, adjust
const int   CENTRE_US  = 1500;   // nudge by 10s if the wheel isn't level at rest
const bool  REVERSE    = false;  // true if the wheel turns the wrong way

// ---- fixed by the printed parts ----
const float GEAR       = 1.4;    // servo degrees per wheel degree
const float MAX_WHEEL  = 34;     // degrees each way; the printed stops are at 40
const float MAX_SPEED  = 90;     // wheel degrees per second
const unsigned long TIMEOUT_MS = 400;   // no message for this long: go back to the middle

#define SERVICE_UUID "7b1f0001-5c3a-4f0e-9a52-1a2e6c9d0e10"
#define ANGLE_UUID   "7b1f0002-5c3a-4f0e-9a52-1a2e6c9d0e10"
const int16_t RELEASE = 32767;   // the phone sends this when it can't see the lane

volatile float target = 0;       // wheel degrees, + = left
volatile unsigned long heard = 0;
volatile bool linked = false;
float angle = 0;
unsigned long last = 0;

void writeServo(float wheelDeg) {
  // the two gears turn opposite ways, so the servo goes the other way from the wheel
  float servoDeg = -wheelDeg * GEAR * (REVERSE ? -1 : 1);
  int us = constrain((int)(CENTRE_US + servoDeg * US_PER_DEG), 700, 2300);
  uint32_t duty = (uint32_t)((uint64_t)us * 65536 / 20000);   // 50 Hz, 16 bit
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(SERVO_PIN, duty);
#else
  ledcWrite(0, duty);
#endif
}

class OnAngle : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    if (c->getLength() != 2) return;                        // not one of ours
    uint8_t *d = c->getData();
    int16_t tenths = (int16_t)(d[0] | (d[1] << 8));         // tenths of a degree, little-endian
    target = tenths == RELEASE ? 0 : constrain(tenths / 10.0f, -MAX_WHEEL, MAX_WHEEL);
    heard = millis();
  }
};
class OnLink : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { linked = true; }
  void onDisconnect(BLEServer *) override { linked = false; target = 0; BLEDevice::startAdvertising(); }
};

void setup() {
  Serial.begin(115200);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(SERVO_PIN, 50, 16);
#else
  ledcSetup(0, 50, 16);
  ledcAttachPin(SERVO_PIN, 0);
#endif
  writeServo(0);                                            // hold the middle from the start
  BLEDevice::init("Lane Demo");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new OnLink());
  BLEService *service = server->createService(SERVICE_UUID);
  BLECharacteristic *c = service->createCharacteristic(ANGLE_UUID,
      BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  c->setCallbacks(new OnAngle());
  service->start();
  BLEDevice::getAdvertising()->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
  Serial.println("Ready. Waiting for the phone.");
  last = millis();
}

void loop() {
  unsigned long now = millis();
  float dt = (now - last) / 1000.0f;
  if (dt < 0.01f) return;
  last = now;
  float want = (linked && now - heard < TIMEOUT_MS) ? target : 0;
  float step = MAX_SPEED * dt;
  angle += constrain(want - angle, -step, step);            // glide, never jump
  writeServo(angle);
}
