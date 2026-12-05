# FOMM-D Native Client Applications

All native client applications are separate deliverables from the FOMM-D server. They connect strictly over the documented REST API (`/api/v1/*`), store no server secrets, respect all server-side RBAC permissions, and include a Settings screen to configure any self-hosted server URL.

## 1. Windows Desktop Client (`clients/desktop/`)

- **Technology**: Electron + electron-builder (MIT License)
- **Supported Target OS**: Windows 10 (64-bit) & Windows 11 (64-bit)
- **Features**: Configurable server URL, Sign In / Sign Out, Browse & Search media, Filter by media type, Upload files, Image/Video/Audio preview modal, Download to local disk.
- **Build `.exe` Installer**:
  ```bash
  cd clients/desktop
  npm install
  npm run build:win
  ```
  Output: `clients/desktop/dist/FOMM-D Media Client Setup 1.0.0.exe`

## 2. Android Client (`clients/android/`)

- **Technology**: Native Kotlin + Android Material 3 + OkHttp (Apache-2.0 License)
- **Supported Target OS**: Android 8.0 (API 26) through Android 15 (API 35)
- **Features**: Server URL settings dialog, Sign In / Sign Out, Browse & Search media, Upload via Android Storage Access Framework, Thumbnail preview, Download to device storage.
- **Build `.apk`**:
  ```bash
  cd clients/android
  # Ensure ANDROID_HOME points to Android SDK (API 35) and JDK 17 is active
  gradle assembleDebug      # Debug APK: app/build/outputs/apk/debug/app-debug.apk
  gradle assembleRelease    # Unsigned Release APK (sign with apksigner / keystore)
  ```

## 3. iOS Client (`clients/ios/`)

- **Technology**: Native SwiftUI (iOS 16+)
- **Supported Target OS**: iOS 16.0 and later
- **Features**: Server URL settings sheet, Sign In / Sign Out, Searchable Media Library, File Importer upload, AsyncImage preview, File metadata detail view.
- **Build & Export Signed `.ipa`** (requires macOS + Xcode 15+ + Apple Developer Program credentials):
  1. Open `clients/ios/Package.swift` in Xcode on macOS, or add `Sources/FOMMDClient/*.swift` to an iOS App target in Xcode.
  2. In **Signing & Capabilities**, select your Apple Developer Team and configure a unique Bundle Identifier (e.g. `org.yourorg.fommd`).
  3. Select **Product → Archive**, then **Distribute App** with your provisioning profile / signing certificate to export the signed `.ipa`.
  4. **Important**: A signed `.ipa` cannot be built or validated on Linux without macOS, Xcode, and Apple signing credentials. Do not treat an unsigned build as installable on physical iOS devices.
