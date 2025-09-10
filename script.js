// ========== Enhanced Authentication System with ESP32 ==========
const MQTT_BROKER = "wss://1494998b45794f319ee0dae0290dab09.s1.eu.hivemq.cloud:8884/mqtt";
const MQTT_USER = "smartMultiPlug";
const MQTT_PASS = "smartMultiPlug1221";

// MQTT Topics
const controlTopics = {
   1: "home/relay1",
   2: "home/relay2",
   3: "home/relay3",
   4: "home/relay4",
};
const statusTopic = "home/status";
const authTopic = "home/auth";
const authResponseTopic = "home/auth/response";
const credentialsChangeTopic = "home/credentials/change";
const credentialsResponseTopic = "home/credentials/response";

// Authentication state
let isAuthenticated = false;
let authenticationInProgress = false;
let credentialsChangeInProgress = false;
let pendingAuthCallbacks = new Map();
let authSessionCounter = 0;

// Switch states and MQTT client
let switchStates = { 1: false, 2: false, 3: false, 4: false };
let client = null;
let sequentialOperationInProgress = false;

// ========== Utility Functions ==========
function generateSessionId() {
   return `session_${Date.now()}_${++authSessionCounter}`;
}

function setCookie(name, value, days) {
   const expires = new Date();
   expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
   document.cookie = `${name}=${value};expires=${expires.toUTCString()};path=/`;
}

function getCookie(name) {
   const nameEQ = name + "=";
   const ca = document.cookie.split(";");
   for (let i = 0; i < ca.length; i++) {
      let c = ca[i];
      while (c.charAt(0) === " ") c = c.substring(1, c.length);
      if (c.indexOf(nameEQ) === 0) return c.substring(nameEQ.length, c.length);
   }
   return null;
}

function deleteCookie(name) {
   document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
}

// ========== MQTT Authentication Functions ==========
function authenticateWithESP32(username, password) {
   return new Promise((resolve, reject) => {
      if (!client || !client.connected) {
         reject("MQTT not connected");
         return;
      }

      const sessionId = generateSessionId();
      const authData = {
         username: username,
         password: password,
         sessionId: sessionId,
      };

      // Store callback for this session
      pendingAuthCallbacks.set(sessionId, { resolve, reject });

      // Set timeout
      setTimeout(() => {
         if (pendingAuthCallbacks.has(sessionId)) {
            pendingAuthCallbacks.delete(sessionId);
            reject("Authentication timeout");
         }
      }, 10000); // 10 second timeout

      // Send authentication request to ESP32
      client.publish(authTopic, JSON.stringify(authData));
      console.log("Authentication request sent to ESP32");
   });
}

function changeCredentialsOnESP32(currentPassword, newUsername, newPassword) {
   return new Promise((resolve, reject) => {
      if (!client || !client.connected) {
         reject("MQTT not connected");
         return;
      }

      const sessionId = generateSessionId();
      const credentialsData = {
         currentPassword: currentPassword,
         newUsername: newUsername,
         newPassword: newPassword,
         sessionId: sessionId,
      };

      // Store callback for this session
      pendingAuthCallbacks.set(sessionId, { resolve, reject });

      // Set timeout
      setTimeout(() => {
         if (pendingAuthCallbacks.has(sessionId)) {
            pendingAuthCallbacks.delete(sessionId);
            reject("Credentials change timeout");
         }
      }, 10000); // 10 second timeout

      // Send credentials change request to ESP32
      client.publish(credentialsChangeTopic, JSON.stringify(credentialsData));
      console.log("Credentials change request sent to ESP32");
   });
}

// ========== MQTT Connection and Setup ==========
function initializeMQTT() {
   const options = {
      username: MQTT_USER,
      password: MQTT_PASS,
      clean: true,
      reconnectPeriod: 2000,
   };

   client = mqtt.connect(MQTT_BROKER, options);

   client.on("connect", () => {
      console.log("Connected to HiveMQ Cloud");
      document.getElementById("connectionStatus").className = "connection-indicator connected";
      document.getElementById("connectionStatus").textContent = "● Connected";
      if (document.getElementById("brokerStatus")) {
         document.getElementById("brokerStatus").textContent = "Online";
      }

      // Subscribe to all topics
      client.subscribe(statusTopic);
      client.subscribe(authResponseTopic);
      client.subscribe(credentialsResponseTopic);
      console.log("Subscribed to MQTT topics");
   });

   client.on("error", (err) => {
      console.error("MQTT Error:", err);
   });

   client.on("reconnect", () => {
      console.log("Reconnecting...");
      document.getElementById("connectionStatus").className = "connection-indicator disconnected";
      document.getElementById("connectionStatus").textContent = "● Reconnecting...";
   });

   client.on("message", (topic, message) => {
      console.log(`Message from ${topic}: ${message.toString()}`);
      handleMQTTMessage(topic, message.toString());
   });
}

function handleMQTTMessage(topic, message) {
   if (topic === authResponseTopic) {
      handleAuthResponse(message);
   } else if (topic === credentialsResponseTopic) {
      handleCredentialsChangeResponse(message);
   } else if (topic === statusTopic) {
      handleStatusMessage(message);
   }
}

function handleAuthResponse(message) {
   try {
      const response = JSON.parse(message);
      const sessionId = response.sessionId;

      if (pendingAuthCallbacks.has(sessionId)) {
         const { resolve, reject } = pendingAuthCallbacks.get(sessionId);
         pendingAuthCallbacks.delete(sessionId);

         if (response.success) {
            resolve(response);
         } else {
            reject(response.message || "Authentication failed");
         }
      }
   } catch (error) {
      console.error("Error parsing auth response:", error);
   }
}

function handleCredentialsChangeResponse(message) {
   try {
      const response = JSON.parse(message);
      const sessionId = response.sessionId;

      if (pendingAuthCallbacks.has(sessionId)) {
         const { resolve, reject } = pendingAuthCallbacks.get(sessionId);
         pendingAuthCallbacks.delete(sessionId);

         if (response.success) {
            resolve(response);
         } else {
            reject(response.message || "Credentials change failed");
         }
      }
   } catch (error) {
      console.error("Error parsing credentials change response:", error);
   }
}

function handleStatusMessage(message) {
   if (message.includes("Living Room")) {
      updateSwitchUI(1, message.includes("ON"));
   } else if (message.includes("Bedroom Fan")) {
      updateSwitchUI(2, message.includes("ON"));
   } else if (message.includes("Kitchen")) {
      updateSwitchUI(3, message.includes("ON"));
   } else if (message.includes("Garden")) {
      updateSwitchUI(4, message.includes("ON"));
   }
   updateActiveCount();
   updateLastUpdateTime();
}

// ========== Form Handlers ==========
document.getElementById("loginForm").addEventListener("submit", async function (e) {
   e.preventDefault();

   if (authenticationInProgress) return;

   const username = document.getElementById("username").value;
   const password = document.getElementById("password").value;
   const rememberMe = document.getElementById("rememberMe").checked;
   const errorDiv = document.getElementById("loginError");
   const warningDiv = document.getElementById("loginWarning");
   const loginBtn = document.getElementById("loginBtn");

   // Clear messages
   errorDiv.textContent = "";
   warningDiv.textContent = "";

   // Check MQTT connection
   if (!client || !client.connected) {
      warningDiv.textContent = "Connecting to system... Please wait.";
      // Try to initialize MQTT if not connected
      if (!client) {
         initializeMQTT();
      }
      setTimeout(() => {
         if (client && client.connected) {
            warningDiv.textContent = "Connected! Please try logging in again.";
         } else {
            errorDiv.textContent = "Cannot connect to system. Please check your connection.";
         }
      }, 3000);
      return;
   }

   authenticationInProgress = true;
   loginBtn.innerHTML = '<div class="spinner"></div>Authenticating...';
   loginBtn.disabled = true;

   try {
      await authenticateWithESP32(username, password);

      // Authentication successful
      isAuthenticated = true;
      if (rememberMe) {
         setCookie("rememberMe", "true", 30);
      }
      showMainPage();
   } catch (error) {
      errorDiv.textContent = error;
      console.error("Authentication failed:", error);
   } finally {
      authenticationInProgress = false;
      loginBtn.innerHTML = "🔑 Sign In";
      loginBtn.disabled = false;
   }
});

document.getElementById("changePasswordForm").addEventListener("submit", async function (e) {
   e.preventDefault();

   if (credentialsChangeInProgress) return;

   const currentPassword = document.getElementById("currentPassword").value;
   const newUsername = document.getElementById("newUsername").value;
   const newPassword = document.getElementById("newPassword").value;
   const confirmPassword = document.getElementById("confirmPassword").value;
   const errorDiv = document.getElementById("changePasswordError");
   const successDiv = document.getElementById("changePasswordSuccess");
   const warningDiv = document.getElementById("changePasswordWarning");
   const changeBtn = document.getElementById("changePasswordBtn");

   // Clear messages
   errorDiv.textContent = "";
   successDiv.textContent = "";
   warningDiv.textContent = "";

   // Validate passwords match
   if (newPassword !== confirmPassword) {
      errorDiv.textContent = "New passwords do not match";
      return;
   }

   // Validate password length
   if (newPassword.length < 3) {
      errorDiv.textContent = "Password must be at least 3 characters long";
      return;
   }

   // Check MQTT connection
   if (!client || !client.connected) {
      errorDiv.textContent = "Not connected to system. Please try again.";
      return;
   }

   credentialsChangeInProgress = true;
   changeBtn.innerHTML = '<div class="spinner"></div>Updating...';
   changeBtn.disabled = true;

   try {
      await changeCredentialsOnESP32(currentPassword, newUsername, newPassword);

      // Credentials changed successfully
      successDiv.textContent = "Credentials updated successfully on ESP32!";
      document.getElementById("changePasswordForm").reset();

      setTimeout(() => {
         showMainPage();
      }, 2000);
   } catch (error) {
      errorDiv.textContent = error;
      console.error("Credentials change failed:", error);
   } finally {
      credentialsChangeInProgress = false;
      changeBtn.innerHTML = "💾 Update";
      changeBtn.disabled = false;
   }
});

// ========== Page Navigation ==========
function checkRememberedUser() {
   const remembered = getCookie("rememberMe");
   return remembered === "true";
}

function showLoginPage() {
   document.getElementById("loginPage").classList.remove("hidden");
   document.getElementById("mainPage").classList.add("hidden");
   document.getElementById("changePasswordPage").classList.add("hidden");
   isAuthenticated = false;
}

function showMainPage() {
   document.getElementById("loginPage").classList.add("hidden");
   document.getElementById("mainPage").classList.remove("hidden");
   document.getElementById("changePasswordPage").classList.add("hidden");

   if (!client || !client.connected) {
      initializeMQTT();
   }
}

function showChangePassword() {
   if (!isAuthenticated) {
      showLoginPage();
      return;
   }
   document.getElementById("loginPage").classList.add("hidden");
   document.getElementById("mainPage").classList.add("hidden");
   document.getElementById("changePasswordPage").classList.remove("hidden");
}

function logout() {
   deleteCookie("rememberMe");
   isAuthenticated = false;
   showLoginPage();
   if (client && client.connected) {
      client.end();
   }
}

// ========== Relay Control Functions (Original) ==========
function toggleSwitch(switchNumber) {
   if (sequentialOperationInProgress || !isAuthenticated) return;

   const newState = !switchStates[switchNumber];
   const payload = newState ? "ON" : "OFF";
   client.publish(controlTopics[switchNumber], payload);
   updateSwitchUI(switchNumber, newState);
   updateActiveCount();
   updateLastUpdateTime();
}

function updateSwitchUI(switchNumber, isOn) {
   switchStates[switchNumber] = isOn;
   const switchCard = document.getElementById(`switch${switchNumber}`);
   const toggle = switchCard.querySelector(".switch-toggle");
   const statusDot = switchCard.querySelector(".status-dot");
   const statusText = switchCard.querySelector(".switch-status span");

   if (isOn) {
      toggle.classList.add("active");
      statusDot.classList.add("on");
      statusText.textContent = "ON";
      switchCard.classList.add("active");
   } else {
      toggle.classList.remove("active");
      statusDot.classList.remove("on");
      statusText.textContent = "OFF";
      switchCard.classList.remove("active");
   }
}

async function allSwitchesOn() {
   if (sequentialOperationInProgress || !isAuthenticated) return;

   sequentialOperationInProgress = true;
   const allOnBtn = document.getElementById("allOnBtn");
   const allOffBtn = document.getElementById("allOffBtn");

   allOnBtn.disabled = true;
   allOffBtn.disabled = true;
   allOnBtn.textContent = "⏳ Turning ON...";

   for (let i = 1; i <= 4; i++) {
      client.publish(controlTopics[i], "ON");
      updateSwitchUI(i, true);
      updateActiveCount();
      updateLastUpdateTime();

      if (i < 4) {
         await new Promise((resolve) => setTimeout(resolve, 300));
      }
   }

   allOnBtn.disabled = false;
   allOffBtn.disabled = false;
   allOnBtn.textContent = "⚡ Turn All ON";
   sequentialOperationInProgress = false;
}

async function allSwitchesOff() {
   if (sequentialOperationInProgress || !isAuthenticated) return;

   sequentialOperationInProgress = true;
   const allOnBtn = document.getElementById("allOnBtn");
   const allOffBtn = document.getElementById("allOffBtn");

   allOnBtn.disabled = true;
   allOffBtn.disabled = true;
   allOffBtn.textContent = "⏳ Turning OFF...";

   for (let i = 1; i <= 4; i++) {
      client.publish(controlTopics[i], "OFF");
      updateSwitchUI(i, false);
      updateActiveCount();
      updateLastUpdateTime();

      if (i < 4) {
         await new Promise((resolve) => setTimeout(resolve, 300));
      }
   }

   allOnBtn.disabled = false;
   allOffBtn.disabled = false;
   allOffBtn.textContent = "🔌 Turn All OFF";
   sequentialOperationInProgress = false;
}

function updateActiveCount() {
   const activeCount = Object.values(switchStates).filter((s) => s).length;
   const activeCountEl = document.getElementById("activeCount");
   if (activeCountEl) {
      activeCountEl.textContent = `${activeCount} of 4`;
   }
}

function updateLastUpdateTime() {
   const now = new Date();
   const timeString = now.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
   });
   const lastUpdateEl = document.getElementById("lastUpdate");
   if (lastUpdateEl) {
      lastUpdateEl.textContent = timeString;
   }
}

// ========== Theme Management ==========
function setTheme(theme) {
   document.body.setAttribute("data-theme", theme);
   document.querySelectorAll(".theme-toggle-btn").forEach((btn) => btn.classList.remove("active"));
   event.target.classList.add("active");
   setCookie("theme", theme, 365);
}

function loadTheme() {
   const savedTheme = getCookie("theme") || "light";
   document.body.setAttribute("data-theme", savedTheme);
   const activeBtn =
      savedTheme === "light"
         ? document.querySelector(".theme-toggle-btn[onclick=\"setTheme('light')\"]")
         : document.querySelector(".theme-toggle-btn[onclick=\"setTheme('dark')\"]");
   if (activeBtn) {
      document
         .querySelectorAll(".theme-toggle-btn")
         .forEach((btn) => btn.classList.remove("active"));
      activeBtn.classList.add("active");
   }
}

// ========== Application Initialization ==========
document.addEventListener("DOMContentLoaded", function () {
   console.log("Initializing Smart Home Control System with ESP32 Authentication");

   loadTheme();

   // Initialize MQTT connection
   initializeMQTT();

   // Check if user should be remembered
   if (checkRememberedUser()) {
      // Show warning that authentication is still required
      document.getElementById("loginWarning").textContent =
         "Remembered session found. Please authenticate with ESP32 to continue.";
   }

   // Always start with login page for ESP32 authentication
   showLoginPage();
   updateActiveCount();
   updateLastUpdateTime();
});
