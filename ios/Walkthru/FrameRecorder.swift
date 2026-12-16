import ARKit
import CoreImage
import Foundation

/// Records posed photo frames from the ARSession that RoomPlan is already running.
///
/// RoomPlan only keeps geometry. For the photoreal tour we also need photos with known camera
/// positions, so while the realtor scans we sample about two frames a second and save, for each:
///   frames/000123.jpg            the camera image (landscape, as the sensor sees it)
///   depth/000123.bin             LiDAR depth in metres, float32, row major (when available)
///   frames.jsonl                 one JSON line: camera-to-world pose, intrinsics, sizes, exposure
/// Frames are skipped when the camera is moving too fast (blur) or tracking is poor.
final class FrameRecorder {
    struct Stats {
        var saved = 0
        var skippedFast = 0
        var skippedTracking = 0
        var coverage: Double = 0          // share of 24 compass directions looked at
        var warning: String?              // live tip for the realtor, nil when all is well
    }

    let folder: URL
    private let arSession: ARSession
    private var timer: Timer?
    private let queue = DispatchQueue(label: "walkthru.frames", qos: .utility)
    private let ciContext = CIContext()
    private var lastPose: simd_float4x4?
    private var lastTime: TimeInterval = 0
    private var yawBins = [Bool](repeating: false, count: 24)
    private var log: FileHandle?
    private(set) var stats = Stats()
    var onStats: ((Stats) -> Void)?

    /// Sampling rate and the fastest turn we accept before calling a frame blurry.
    var interval: TimeInterval = 0.5
    var maxDegreesPerSecond: Float = 40
    var minAmbientLumens: CGFloat = 250

    init(folder: URL, arSession: ARSession) {
        self.folder = folder
        self.arSession = arSession
    }

    func start() {
        let fm = FileManager.default
        try? fm.createDirectory(at: folder.appendingPathComponent("frames"), withIntermediateDirectories: true)
        try? fm.createDirectory(at: folder.appendingPathComponent("depth"), withIntermediateDirectories: true)
        let logURL = folder.appendingPathComponent("frames.jsonl")
        if !fm.fileExists(atPath: logURL.path) { fm.createFile(atPath: logURL.path, contents: nil) }
        log = try? FileHandle(forWritingTo: logURL)
        _ = try? log?.seekToEnd()
        timer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in self?.sample() }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        queue.sync { try? log?.close() }
    }

    private func sample() {
        guard let frame = arSession.currentFrame else { return }
        let pose = frame.camera.transform
        let now = frame.timestamp
        var warning: String?

        // 1. Tracking must be good, or the pose is wrong and the frame is useless.
        guard case .normal = frame.camera.trackingState else {
            stats.skippedTracking += 1
            stats.warning = "Hold still for a moment so the phone can find its place"
            onStats?(stats)
            return
        }

        // 2. Turning too fast blurs the photo.
        if let last = lastPose, now > lastTime {
            let degPerSec = angleBetween(last, pose) * 180 / .pi / Float(now - lastTime)
            if degPerSec > maxDegreesPerSecond {
                stats.skippedFast += 1
                stats.warning = "Slow down, turn more gently"
                lastPose = pose; lastTime = now
                onStats?(stats)
                return
            }
        }
        lastPose = pose; lastTime = now

        // 3. Dark rooms make grainy photos. We keep the frame but tell the realtor.
        if let light = frame.lightEstimate, light.ambientIntensity < minAmbientLumens {
            warning = "It's dark here. Turn the lights on and open the blinds"
        }

        // 4. Coverage: which way is the camera facing (compass direction, ignoring tilt)?
        let fwd = -simd_make_float3(pose.columns.2)
        let yaw = atan2(fwd.x, -fwd.z)                       // -pi...pi
        let bin = Int(((yaw + .pi) / (2 * .pi)) * Float(yawBins.count)) % yawBins.count
        yawBins[bin] = true
        stats.coverage = Double(yawBins.filter { $0 }.count) / Double(yawBins.count)
        if warning == nil && stats.coverage < 0.75 && stats.saved > 20 {
            warning = "Keep turning so you see every wall and corner"
        }

        let index = stats.saved
        stats.saved += 1
        stats.warning = warning
        onStats?(stats)

        // Copy what we need now; ARFrames must not be held on to.
        let image = CIImage(cvPixelBuffer: frame.capturedImage)
        let width = CVPixelBufferGetWidth(frame.capturedImage)
        let height = CVPixelBufferGetHeight(frame.capturedImage)
        let K = frame.camera.intrinsics
        let depthCopy = (frame.sceneDepth ?? frame.smoothedSceneDepth).map { copyDepth($0.depthMap) }
        let exposure = frame.camera.exposureDuration
        let lumens = frame.lightEstimate?.ambientIntensity

        queue.async { [weak self] in
            guard let self else { return }
            let name = String(format: "%06d", index)
            let jpgURL = self.folder.appendingPathComponent("frames/\(name).jpg")
            if let cs = CGColorSpace(name: CGColorSpace.sRGB),
               let jpg = self.ciContext.jpegRepresentation(of: image, colorSpace: cs,
                                                            options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.85]) {
                try? jpg.write(to: jpgURL)
            }
            var entry: [String: Any] = [
                "index": index,
                "file": "frames/\(name).jpg",
                "timestamp": now,
                "width": width, "height": height,
                // camera-to-world, column major; camera looks down -z with +y up (OpenGL / nerfstudio convention)
                "transform": flatten(pose),
                "fx": K[0][0], "fy": K[1][1], "cx": K[2][0], "cy": K[2][1],
                "exposure": exposure,
            ]
            if let lumens { entry["ambientLumens"] = lumens }
            if let (data, dw, dh) = depthCopy {
                try? data.write(to: self.folder.appendingPathComponent("depth/\(name).bin"))
                entry["depth"] = ["file": "depth/\(name).bin", "width": dw, "height": dh, "format": "float32_m"]
            }
            if let line = try? JSONSerialization.data(withJSONObject: entry) {
                self.log?.write(line)
                self.log?.write("\n".data(using: .utf8)!)
            }
        }
    }

    private func copyDepth(_ buf: CVPixelBuffer) -> (Data, Int, Int) {
        CVPixelBufferLockBaseAddress(buf, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buf, .readOnly) }
        let w = CVPixelBufferGetWidth(buf), h = CVPixelBufferGetHeight(buf)
        let rowBytes = CVPixelBufferGetBytesPerRow(buf)
        var data = Data(capacity: w * h * 4)
        if let base = CVPixelBufferGetBaseAddress(buf) {
            for y in 0..<h { data.append(base.advanced(by: y * rowBytes).assumingMemoryBound(to: UInt8.self), count: w * 4) }
        }
        return (data, w, h)
    }
}

/// Rotation angle between two camera orientations, in radians.
func angleBetween(_ a: simd_float4x4, _ b: simd_float4x4) -> Float {
    let qa = simd_quatf(a), qb = simd_quatf(b)
    let d = min(1, abs(simd_dot(qa.vector, qb.vector)))
    return 2 * acos(d)
}

func flatten(_ m: simd_float4x4) -> [Float] {
    [m.columns.0, m.columns.1, m.columns.2, m.columns.3].flatMap { [$0.x, $0.y, $0.z, $0.w] }
}
