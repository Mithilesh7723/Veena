#!/bin/bash
APK_PATH="/home/getepay/Desktop/Skibidi/android/app/build/outputs/apk/debug/app-debug.apk"

echo "=================================================="
echo "VEENA Music — USB Push & Install Utility"
echo "=================================================="

# Check for attached physical devices (exclude Genymotion localhost)
get_physical_device() {
  adb devices | grep -v "127.0.0.1" | grep -v "List of" | grep "device$" | awk '{print $1}' | head -n 1
}

DEVICE_SERIAL=$(get_physical_device)

if [ -z "$DEVICE_SERIAL" ]; then
  echo "Looking for connected physical Android device..."
  # Check if Xiaomi is connected in MTP mode
  if lsusb | grep -q "2717"; then
    echo ""
    echo "⚠️  Detected Xiaomi / POCO phone connected via USB, but USB Debugging is currently OFF (MTP mode: 2717:ff40)."
    echo ""
    echo "Please perform these 2 quick steps on your phone:"
    echo "  1. Open Settings -> Additional Settings -> Developer Options"
    echo "  2. Toggle ON 'USB Debugging' and 'Install via USB'"
    echo "  3. When prompted on screen with 'Allow USB debugging?', check 'Always allow' and tap OK."
    echo ""
    echo "Waiting for device to switch to USB Debugging mode..."
    
    # Wait up to 60 seconds
    for i in {1..60}; do
      DEVICE_SERIAL=$(get_physical_device)
      if [ -n "$DEVICE_SERIAL" ]; then
        echo "✅ Device detected with serial: $DEVICE_SERIAL"
        break
      fi
      sleep 1
    done
  fi
fi

if [ -z "$DEVICE_SERIAL" ]; then
  echo "❌ No physical USB Android device detected with USB Debugging enabled."
  exit 1
fi

echo "Installing $APK_PATH to device $DEVICE_SERIAL..."
adb -s "$DEVICE_SERIAL" install -r "$APK_PATH"

if [ $? -eq 0 ]; then
  echo "🚀 Launching VEENA on $DEVICE_SERIAL..."
  adb -s "$DEVICE_SERIAL" shell am start -n com.veena.music/.MainActivity
  echo "✅ Installed and launched successfully on your phone!"
else
  echo "❌ Installation failed. Please ensure 'Install via USB' is enabled in Developer Options."
  exit 1
fi
