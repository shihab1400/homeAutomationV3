#include <WiFi.h>
#include <PubSubClient.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <ArduinoJson.h>

// ========== WiFi Credentials ==========
const char* ssid = "Turn around and BEND to connect";
const char* password = "agetakade";

// ========== HiveMQ Cloud Broker ==========
const char* mqtt_server = "1494998b45794f319ee0dae0290dab09.s1.eu.hivemq.cloud";
const int mqtt_port = 8883;
const char* mqtt_user = "smartMultiPlug";
const char* mqtt_pass = "smartMultiPlug1221";

// ========== Authentication ==========
Preferences preferences;
String stored_username = "admin";
String stored_password = "admin";

// Relay pins (connected to 4-channel relay module)
const int relayPins[4] = {4, 19, 21, 22};
const char* relayNames[4] = {"Living Room Lights", "Bedroom Fan", "Kitchen Appliances", "Garden Lights"};
bool relayStates[4] = {false, false, false, false};

// WiFi + MQTT client
WiFiClientSecure espClient;
PubSubClient client(espClient);

// MQTT Topics
const char* controlTopics[4] = {"home/relay1", "home/relay2", "home/relay3", "home/relay4"};
const char* statusTopic = "home/status";
const char* authTopic = "home/auth";
const char* authResponseTopic = "home/auth/response";
const char* credentialsChangeTopic = "home/credentials/change";
const char* credentialsResponseTopic = "home/credentials/response";

// ====== Load Stored Credentials ======
void loadCredentials() {
  preferences.begin("auth", false);
  stored_username = preferences.getString("username", "admin");
  stored_password = preferences.getString("password", "admin");
  preferences.end();
  
  Serial.println("Loaded credentials from storage:");
  Serial.println("Username: " + stored_username);
  Serial.println("Password: " + stored_password);
}

// ====== Save Credentials ======
void saveCredentials(String username, String password) {
  preferences.begin("auth", false);
  preferences.putString("username", username);
  preferences.putString("password", password);
  preferences.end();
  
  stored_username = username;
  stored_password = password;
  
  Serial.println("Credentials saved successfully:");
  Serial.println("New Username: " + username);
  Serial.println("New Password: " + password);
}

// ====== Handle Authentication Request ======
void handleAuthRequest(String payload) {
  DynamicJsonDocument doc(1024);
  deserializeJson(doc, payload);
  
  String username = doc["username"];
  String password = doc["password"];
  String sessionId = doc["sessionId"];
  
  Serial.println("Authentication request received:");
  Serial.println("Username: " + username);
  Serial.println("Password: " + password);
  Serial.println("Session ID: " + sessionId);
  
  DynamicJsonDocument response(512);
  response["sessionId"] = sessionId;
  
  if (username == stored_username && password == stored_password) {
    response["success"] = true;
    response["message"] = "Authentication successful";
    Serial.println("Authentication: SUCCESS");
  } else {
    response["success"] = false;
    response["message"] = "Invalid username or password";
    Serial.println("Authentication: FAILED");
  }
  
  String responseString;
  serializeJson(response, responseString);
  client.publish(authResponseTopic, responseString.c_str());
}

// ====== Handle Credentials Change Request ======
void handleCredentialsChange(String payload) {
  DynamicJsonDocument doc(1024);
  deserializeJson(doc, payload);
  
  String currentPassword = doc["currentPassword"];
  String newUsername = doc["newUsername"];
  String newPassword = doc["newPassword"];
  String sessionId = doc["sessionId"];
  
  Serial.println("Credentials change request received:");
  Serial.println("Current Password: " + currentPassword);
  Serial.println("New Username: " + newUsername);
  Serial.println("New Password: " + newPassword);
  Serial.println("Session ID: " + sessionId);
  
  DynamicJsonDocument response(512);
  response["sessionId"] = sessionId;
  
  if (currentPassword == stored_password) {
    saveCredentials(newUsername, newPassword);
    response["success"] = true;
    response["message"] = "Credentials updated successfully";
    Serial.println("Credentials change: SUCCESS");
  } else {
    response["success"] = false;
    response["message"] = "Current password is incorrect";
    Serial.println("Credentials change: FAILED - Wrong current password");
  }
  
  String responseString;
  serializeJson(response, responseString);
  client.publish(credentialsResponseTopic, responseString.c_str());
}

// ====== MQTT Callback ======
void callback(char* topic, byte* payload, unsigned int length) {
  String message;
  for (int i = 0; i < length; i++) {
    message += (char)payload[i];
  }
  Serial.printf("Message on [%s]: %s\n", topic, message.c_str());

  // Handle authentication requests
  if (String(topic) == authTopic) {
    handleAuthRequest(message);
    return;
  }
  
  // Handle credentials change requests
  if (String(topic) == credentialsChangeTopic) {
    handleCredentialsChange(message);
    return;
  }

  // Handle relay control (existing functionality)
  for (int i = 0; i < 4; i++) {
    if (String(topic) == controlTopics[i]) {
      bool newState = (message == "ON");
      relayStates[i] = newState;
      
      digitalWrite(relayPins[i], newState ? HIGH : LOW);
      
      Serial.printf("Relay %d (%s) -> %s (Pin %d set to %s)\n", 
                    i + 1, relayNames[i], 
                    newState ? "ON" : "OFF",
                    relayPins[i],
                    newState ? "HIGH" : "LOW");

      String statusMsg = String(relayNames[i]) + " is " + (newState ? "ON" : "OFF");
      client.publish(statusTopic, statusMsg.c_str());
    }
  }
}

// ====== Reconnect to MQTT ======
void reconnect() {
  while (!client.connected()) {
    Serial.print("Attempting MQTT connection...");
    if (client.connect("ESP32Client", mqtt_user, mqtt_pass)) {
      Serial.println("connected");
      
      // Subscribe to all topics
      for (int i = 0; i < 4; i++) {
        client.subscribe(controlTopics[i]);
      }
      client.subscribe(authTopic);
      client.subscribe(credentialsChangeTopic);
      
      // Send initial status for all relays
      for (int i = 0; i < 4; i++) {
        String statusMsg = String(relayNames[i]) + " is " + (relayStates[i] ? "ON" : "OFF");
        client.publish(statusTopic, statusMsg.c_str());
        delay(100);
      }
    } else {
      Serial.print("failed, rc=");
      Serial.println(client.state());
      delay(5000);
    }
  }
}

// ====== Setup ======
void setup() {
  Serial.begin(115200);
  Serial.println("\n=== ESP32 Smart Home Controller with Authentication ===");

  // Load stored credentials
  loadCredentials();

  // Initialize relay pins
  for (int i = 0; i < 4; i++) {
    pinMode(relayPins[i], OUTPUT);
    digitalWrite(relayPins[i], LOW);
    Serial.printf("Relay %d (%s) initialized - Pin %d set to LOW (NC contact closed)\n", 
                  i + 1, relayNames[i], relayPins[i]);
  }

  // Connect WiFi
  WiFi.begin(ssid, password);
  Serial.print("Connecting to WiFi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWiFi connected!");
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());

  // Secure connection (TLS)
  espClient.setInsecure();
  client.setServer(mqtt_server, mqtt_port);
  client.setCallback(callback);

  Serial.println("Setup complete. Ready for MQTT commands and authentication.");
  Serial.println("Current stored credentials:");
  Serial.println("Username: " + stored_username);
  Serial.println("Password: " + stored_password);
}

// ====== Loop ======
void loop() {
  if (!client.connected()) {
    reconnect();
  }
  client.loop();
  
  // Heartbeat message every 30 seconds
  static unsigned long lastHeartbeat = 0;
  if (millis() - lastHeartbeat > 30000) {
    client.publish("home/heartbeat", "ESP32 Online - Authentication Enabled");
    lastHeartbeat = millis();
  }
}