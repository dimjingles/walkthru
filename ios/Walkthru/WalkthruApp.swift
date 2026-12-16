import SwiftUI
import RoomPlan

@main
struct WalkthruApp: App {
    @StateObject private var store = ListingStore()

    var body: some Scene {
        WindowGroup {
            if RoomCaptureSession.isSupported {
                ListingsView().environmentObject(store)
            } else {
                ContentUnavailableView(
                    "This iPhone can't scan rooms",
                    systemImage: "camera.metering.unknown",
                    description: Text("Walkthru needs an iPhone or iPad with LiDAR (iPhone 12 Pro or newer Pro model).")
                )
            }
        }
    }
}
