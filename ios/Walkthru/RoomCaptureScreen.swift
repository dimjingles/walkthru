import ARKit
import RoomPlan
import SwiftUI

/// One ARSession shared by every room of a listing, so rooms share a coordinate frame and
/// StructureBuilder can stitch them into one house. After each room the session's world map is
/// saved; a later visit loads it and relocalizes (point the device at an already-scanned room)
/// before scanning more rooms, so a house can be captured over several sessions.
@MainActor
final class HouseScan: ObservableObject {
    let arSession = ARSession()
    @Published var relocalized = false
    var started = false

    nonisolated static func worldMapURL(_ folder: URL) -> URL { folder.appendingPathComponent(".worldmap") }

    /// Start (or continue) the session. Returns true if it is relocalizing against a saved map.
    func prepare(listingFolder: URL) -> Bool {
        guard !started else { return false }
        started = true
        guard let data = try? Data(contentsOf: Self.worldMapURL(listingFolder)),
              let map = try? NSKeyedUnarchiver.unarchivedObject(ofClass: ARWorldMap.self, from: data) else {
            relocalized = true
            return false
        }
        let cfg = ARWorldTrackingConfiguration()
        cfg.initialWorldMap = map
        arSession.run(cfg, options: [.resetTracking, .removeExistingAnchors])
        return true
    }

    func saveWorldMap(to listingFolder: URL) async -> Bool {
        await withCheckedContinuation { cont in
            arSession.getCurrentWorldMap { map, _ in
                guard let map, let data = try? NSKeyedArchiver.archivedData(withRootObject: map, requiringSecureCoding: true) else {
                    cont.resume(returning: false); return
                }
                cont.resume(returning: (try? data.write(to: Self.worldMapURL(listingFolder), options: .atomic)) != nil)
            }
        }
    }
}

/// Live numbers the coaching overlay shows while a room is being scanned.
@MainActor
final class CaptureCoach: ObservableObject {
    @Published var frames = 0
    @Published var coverage: Double = 0
    @Published var tip: String? = "Start in a doorway. Walk slowly along the walls, pointing at each corner."
    @Published var system: String?
    @Published var finishing = false
    @Published var relocalizing = false
    var coverageCelebrated = false
}

/// Full-screen scanner for one room: RoomPlan's live 3D view, our frame recorder, and coaching.
struct RoomCaptureScreen: View {
    let roomName: String
    let folder: URL                     // where this room's files go
    let listingFolder: URL
    @ObservedObject var scan: HouseScan
    var onFinish: (CapturedRoom?, FrameRecorder.Stats, TimeInterval) -> Void

    @StateObject private var coach = CaptureCoach()
    @State private var controller: RoomCaptureController?
    @State private var confirmCancel = false

    var body: some View {
        ZStack {
            RoomCaptureRepresentable(folder: folder, listingFolder: listingFolder, scan: scan, coach: coach,
                                     controller: $controller, done: onFinish)
                .ignoresSafeArea()

            VStack {
                VStack(spacing: 6) {
                    Text(roomName).font(.headline)
                    if coach.relocalizing {
                        Label("Point at a room you already scanned so this scan lines up with it", systemImage: "scope")
                            .font(.callout).multilineTextAlignment(.center)
                    } else {
                        HStack(spacing: 16) {
                            Label("\(coach.frames) photos", systemImage: "camera")
                            Label("\(Int(coach.coverage * 100))% seen", systemImage: "circle.dashed")
                        }
                        .font(.subheadline.monospacedDigit())
                        CoverageBar(value: coach.coverage).frame(height: 6)
                        if let tip = coach.system ?? coach.tip {
                            Text(tip).font(.callout).multilineTextAlignment(.center)
                        }
                    }
                }
                .padding(12)
                .frame(maxWidth: 520)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
                .padding()

                Spacer()

                HStack {
                    Button("Cancel", role: .cancel) { confirmCancel = true }
                        .buttonStyle(.bordered)
                    Spacer()
                    Button {
                        coach.finishing = true
                        controller?.finish()
                    } label: {
                        Label(coach.finishing ? "Processing…" : "Room done", systemImage: "checkmark")
                            .frame(minWidth: 140)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(coach.finishing || coach.relocalizing || coach.frames < 5)
                }
                .padding()
            }
        }
        .confirmationDialog("Discard this room's scan?", isPresented: $confirmCancel, titleVisibility: .visible) {
            Button("Discard scan", role: .destructive) { controller?.cancel(); onFinish(nil, .init(), 0) }
            Button("Keep scanning", role: .cancel) {}
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
        .statusBarHidden()
    }
}

struct CoverageBar: View {
    let value: Double
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.secondary.opacity(0.3))
                Capsule().fill(value >= 0.85 ? Color.green : Color.accentColor)
                    .frame(width: g.size.width * min(1, value))
            }
        }
        .animation(.easeOut, value: value)
    }
}

struct RoomCaptureRepresentable: UIViewControllerRepresentable {
    let folder: URL
    let listingFolder: URL
    let scan: HouseScan
    let coach: CaptureCoach
    @Binding var controller: RoomCaptureController?
    let done: (CapturedRoom?, FrameRecorder.Stats, TimeInterval) -> Void

    func makeUIViewController(context: Context) -> RoomCaptureController {
        let c = RoomCaptureController(folder: folder, listingFolder: listingFolder, scan: scan, coach: coach, done: done)
        DispatchQueue.main.async { controller = c }
        return c
    }

    func updateUIViewController(_ vc: RoomCaptureController, context: Context) {}
}

final class RoomCaptureController: UIViewController, RoomCaptureViewDelegate {
    private let folder: URL
    private let listingFolder: URL
    private let scan: HouseScan
    private let coach: CaptureCoach
    private let done: (CapturedRoom?, FrameRecorder.Stats, TimeInterval) -> Void
    private var captureView: RoomCaptureView!
    private var recorder: FrameRecorder!
    private var cancelled = false
    private var started = Date()
    private var timers: [Timer] = []

    init(folder: URL, listingFolder: URL, scan: HouseScan, coach: CaptureCoach,
         done: @escaping (CapturedRoom?, FrameRecorder.Stats, TimeInterval) -> Void) {
        self.folder = folder
        self.listingFolder = listingFolder
        self.scan = scan
        self.coach = coach
        self.done = done
        super.init(nibName: nil, bundle: nil)
    }

    // RoomCaptureViewDelegate inherits NSCoding; we never archive this controller.
    required init?(coder: NSCoder) { fatalError("not used") }
    override func encode(with coder: NSCoder) {}

    override func viewDidLoad() {
        super.viewDidLoad()
        captureView = RoomCaptureView(frame: view.bounds, arSession: scan.arSession)
        captureView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        captureView.delegate = self
        view.addSubview(captureView)

        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        recorder = FrameRecorder(folder: folder, arSession: scan.arSession)
        let coach = self.coach
        recorder.onStats = { s in
            Task { @MainActor in
                coach.frames = s.saved
                coach.coverage = s.coverage
                coach.tip = s.warning
                if s.coverage >= 0.85 && !coach.coverageCelebrated {
                    coach.coverageCelebrated = true
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    if s.warning == nil { coach.tip = "Great coverage. Get the corners and doorways, then tap Room done." }
                }
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if scan.prepare(listingFolder: listingFolder) {
            coach.relocalizing = true
            timers.append(Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.checkRelocalized() }
            })
        } else {
            begin()
        }
        timers.append(Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkSystem() }
        })
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        timers.forEach { $0.invalidate() }
        timers = []
    }

    private func checkRelocalized() {
        guard coach.relocalizing, let frame = scan.arSession.currentFrame else { return }
        if case .normal = frame.camera.trackingState {
            scan.relocalized = true
            coach.relocalizing = false
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            begin()
        }
    }

    private func begin() {
        started = Date()
        captureView.captureSession.run(configuration: RoomCaptureSession.Configuration())
        recorder.start()
    }

    /// Heat, storage and battery: warn the realtor before they become a problem.
    private func checkSystem() {
        var msg: String?
        switch ProcessInfo.processInfo.thermalState {
        case .serious: msg = "The device is getting hot. Finish this room, then let it cool down."
        case .critical: msg = "The device is too hot to keep scanning. Tap Room done now."
        default: break
        }
        let home = URL(fileURLWithPath: NSHomeDirectory())
        if let free = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage,
           free < 1_000_000_000 {
            msg = "Storage is almost full. Finish this room and upload before scanning more."
        }
        UIDevice.current.isBatteryMonitoringEnabled = true
        if msg == nil, UIDevice.current.batteryState == .unplugged, UIDevice.current.batteryLevel >= 0, UIDevice.current.batteryLevel < 0.1 {
            msg = "Battery is low. Plug in soon."
        }
        coach.system = msg
    }

    func finish() {
        recorder.stop()
        // Keep the ARSession running so the next room stays in the same coordinate frame.
        captureView.captureSession.stop(pauseARSession: false)
    }

    func cancel() {
        cancelled = true
        recorder.stop()
        captureView.captureSession.stop(pauseARSession: false)
        try? FileManager.default.removeItem(at: folder)
    }

    // MARK: RoomCaptureViewDelegate

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        !cancelled
    }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        guard !cancelled else { return }
        if let error { print("RoomPlan processing error:", error) }
        // Apple's full encoding (lets us rebuild the house later), our simple JSON, and a USDZ to preview.
        if let data = try? JSONEncoder().encode(processedResult) {
            try? data.write(to: folder.appendingPathComponent("capturedroom.json"))
        }
        try? processedResult.export(to: folder.appendingPathComponent("room.usdz"), exportOptions: .parametric)
        try? RoomPlanExport.json(rooms: [processedResult], structure: nil)
            .write(to: folder.appendingPathComponent("room.json"))
        done(processedResult, recorder.stats, Date().timeIntervalSince(started))
    }
}
