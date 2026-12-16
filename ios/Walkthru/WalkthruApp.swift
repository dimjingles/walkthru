import SwiftUI
import RoomPlan

@main
struct WalkthruApp: App {
    @StateObject private var store = ListingStore()

    var body: some Scene {
        WindowGroup {
            ListingsView().environmentObject(store)
        }
    }
}

/// Devices without LiDAR (and the simulator) can't run RoomPlan. They run in demo mode:
/// "Scan a room" adds a sample scanned room so the rest of the app and the upload can be tested.
var isDemoMode: Bool { !RoomCaptureSession.isSupported }
