import RoomPlan
import SwiftUI

@main
struct WalkthruApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var store = ListingStore()
    @StateObject private var api = APIClient.shared
    @StateObject private var uploads = UploadManager.shared
    @AppStorage("skippedSignIn") private var skippedSignIn = false

    var body: some Scene {
        WindowGroup {
            Group {
                if api.isSignedIn || skippedSignIn {
                    ListingsView()
                } else {
                    AuthView(onSkip: { skippedSignIn = true })
                }
            }
            .environmentObject(store)
            .environmentObject(api)
            .environmentObject(uploads)
            .task {
                uploads.resume(store: store)
                await api.refreshMe()
            }
        }
    }
}

/// Devices without LiDAR (and the simulator) can't run RoomPlan. They run in demo mode:
/// "Add a demo room" adds a sample scanned room so the rest of the app and the upload can be tried.
var isDemoMode: Bool { !RoomCaptureSession.isSupported }
