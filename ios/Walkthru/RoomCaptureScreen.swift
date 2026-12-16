import ARKit
import RoomPlan
import SwiftUI

/// Holds the one ARSession used for every room of a listing, plus the rooms scanned so far.
/// Scanning all rooms in one session keeps them in the same coordinate frame, which is what lets
/// StructureBuilder stitch them into one house afterwards.
@MainActor
final class HouseScan: ObservableObject {
    let arSession = ARSession()
    @Published var rooms: [CapturedRoom] = []
}

/// Live numbers the coaching overlay shows while a room is being scanned.
@MainActor
final class CaptureCoach: ObservableObject {
    @Published var frames = 0
    @Published var coverage: Double = 0
    @Published var tip: String? = "Start in a doorway. Walk slowly around the room's edge."
    @Published var finishing = false
}

/// Full-screen scanner for one room: RoomPlan's live 3D view, our frame recorder, and coaching.
struct RoomCaptureScreen: View {
    let roomName: String
    let folder: URL                     // where this room's files go
    @ObservedObject var scan: HouseScan
    var onFinish: (RoomRecord?) -> Void

    @StateObject private var coach = CaptureCoach()
    @State private var controller: RoomCaptureController?

    var body: some View {
        ZStack {
            RoomCaptureRepresentable(folder: folder, scan: scan, coach: coach, controller: $controller) { captured, stats in
                guard let captured else { onFinish(nil); return }
                scan.rooms.append(captured)
                var record = RoomRecord(name: roomName)
                record.frameCount = stats.saved
                record.coverage = stats.coverage
                if stats.coverage < 0.75 { record.warnings.append("Only \(Int(stats.coverage * 100))% of the room was looked at") }
                if stats.saved < 30 { record.warnings.append("Few photos (\(stats.saved)); the tour may have holes") }
                onFinish(record)
            }
            .ignoresSafeArea()

            VStack {
                VStack(spacing: 6) {
                    Text(roomName).font(.headline)
                    HStack(spacing: 16) {
                        Label("\(coach.frames) photos", systemImage: "camera")
                        Label("\(Int(coach.coverage * 100))% seen", systemImage: "circle.dashed")
                    }
                    .font(.subheadline.monospacedDigit())
                    if let tip = coach.tip {
                        Text(tip).font(.callout).multilineTextAlignment(.center)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
                .padding()

                Spacer()

                HStack {
                    Button("Cancel", role: .cancel) { controller?.cancel(); onFinish(nil) }
                        .buttonStyle(.bordered)
                    Spacer()
                    Button {
                        coach.finishing = true
                        controller?.finish()
                    } label: {
                        Label(coach.finishing ? "Processing…" : "Room done", systemImage: "checkmark")
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(coach.finishing)
                }
                .padding()
            }
        }
    }
}

struct RoomCaptureRepresentable: UIViewControllerRepresentable {
    let folder: URL
    let scan: HouseScan
    let coach: CaptureCoach
    @Binding var controller: RoomCaptureController?
    let done: (CapturedRoom?, FrameRecorder.Stats) -> Void

    func makeUIViewController(context: Context) -> RoomCaptureController {
        let c = RoomCaptureController(folder: folder, arSession: scan.arSession, coach: coach, done: done)
        DispatchQueue.main.async { controller = c }
        return c
    }

    func updateUIViewController(_ vc: RoomCaptureController, context: Context) {}
}

final class RoomCaptureController: UIViewController, RoomCaptureViewDelegate {
    private let folder: URL
    private let arSession: ARSession
    private let coach: CaptureCoach
    private let done: (CapturedRoom?, FrameRecorder.Stats) -> Void
    private var captureView: RoomCaptureView!
    private var recorder: FrameRecorder!
    private var cancelled = false

    init(folder: URL, arSession: ARSession, coach: CaptureCoach, done: @escaping (CapturedRoom?, FrameRecorder.Stats) -> Void) {
        self.folder = folder
        self.arSession = arSession
        self.coach = coach
        self.done = done
        super.init(nibName: nil, bundle: nil)
    }

    // RoomCaptureViewDelegate inherits NSCoding; we never archive this controller.
    required init?(coder: NSCoder) { fatalError("not used") }
    override func encode(with coder: NSCoder) {}

    override func viewDidLoad() {
        super.viewDidLoad()
        captureView = RoomCaptureView(frame: view.bounds, arSession: arSession)
        captureView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        captureView.delegate = self
        view.addSubview(captureView)

        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        recorder = FrameRecorder(folder: folder, arSession: arSession)
        recorder.onStats = { [weak self] s in
            Task { @MainActor in
                self?.coach.frames = s.saved
                self?.coach.coverage = s.coverage
                self?.coach.tip = s.warning
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        captureView.captureSession.run(configuration: RoomCaptureSession.Configuration())
        recorder.start()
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

    // RoomCaptureView shows Apple's own coaching (move closer, slow down, turn on lights) on screen,
    // so we don't take over the session delegate; our overlay adds photo count and coverage.

    // MARK: RoomCaptureViewDelegate

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        !cancelled
    }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        guard !cancelled else { return }
        if let error { print("RoomPlan processing error:", error) }
        // Save RoomPlan's own result (full fidelity) and a USDZ for quick viewing on a Mac.
        let enc = JSONEncoder()
        if let data = try? enc.encode(processedResult) {
            try? data.write(to: folder.appendingPathComponent("capturedroom.json"))
        }
        try? processedResult.export(to: folder.appendingPathComponent("room.usdz"), exportOptions: .parametric)
        try? RoomPlanExport.json(rooms: [processedResult], structure: nil)
            .write(to: folder.appendingPathComponent("room.json"))
        done(processedResult, recorder.stats)
    }
}
