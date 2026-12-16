import CryptoKit
import Foundation
import UIKit

/// Uploads a listing folder in the background, resumably.
///
/// 1. Hash every file and send the manifest (POST listings/{id}/uploads). The server answers with
///    how much of each file it already has, so a second attempt only sends what's missing.
/// 2. Each file goes up as its own task on a background URLSession, so uploads continue when the
///    app is in the background or closed by the system. Partly sent files resume with Content-Range.
/// 3. When every file has arrived, POST uploads/{id}/complete starts processing on the server.
@MainActor
final class UploadManager: NSObject, ObservableObject {
    static let shared = UploadManager()
    static let sessionId = "app.walkthru.upload"

    struct Progress: Equatable {
        var sentBytes: Int64 = 0
        var totalBytes: Int64 = 0
        var filesLeft = 0
        var message = ""
        var fraction: Double { totalBytes > 0 ? Double(sentBytes) / Double(totalBytes) : 0 }
    }

    /// Saved per listing so uploads survive the app being relaunched.
    private struct State: Codable {
        var uploadId: String
        var remoteId: String
        var pending: [String: Int64]      // path -> size still expected
        var attempts: [String: Int] = [:]
        var baseBytes: Int64 = 0          // bytes the server had before this run
        var totalBytes: Int64 = 0
    }

    @Published private(set) var progress: [UUID: Progress] = [:]
    var store: ListingStore?
    var backgroundCompletion: (() -> Void)?

    private var states: [UUID: State] = [:]
    private var taskBytes: [Int: Int64] = [:]
    private lazy var session: URLSession = {
        let cfg = URLSessionConfiguration.background(withIdentifier: Self.sessionId)
        cfg.sessionSendsLaunchEvents = true
        cfg.isDiscretionary = false
        cfg.allowsCellularAccess = UserDefaults.standard.object(forKey: "allowCellular") as? Bool ?? false
        cfg.httpMaximumConnectionsPerHost = 4
        return URLSession(configuration: cfg, delegate: self, delegateQueue: .main)
    }()

    func isUploading(_ id: UUID) -> Bool { states[id] != nil }

    /// Reconnect to the background session at launch and pick up any unfinished uploads.
    func resume(store: ListingStore) {
        self.store = store
        _ = session
        for l in store.listings where l.uploadState == .uploading {
            if let s = loadState(l.id) { states[l.id] = s; updateProgress(l.id, message: "Uploading") }
        }
        session.getAllTasks { tasks in
            Task { @MainActor in
                // anything pending but without a live task was lost (e.g. app was force-quit): reschedule it
                let live = Set(tasks.compactMap { $0.taskDescription })
                for (id, st) in self.states {
                    let missing = st.pending.keys.filter { !live.contains("\(id.uuidString)|\($0)") }
                    if !missing.isEmpty { await self.reschedule(id, paths: missing) }
                }
            }
        }
    }

    func start(listingId id: UUID) async {
        guard let store, let listing = store.listing(id) else { return }
        guard states[id] == nil else { return }
        let api = APIClient.shared
        store.mutate(id) { $0.uploadState = .uploading; $0.remoteError = nil }
        updateProgress(id, message: "Preparing files")
        do {
            // 1. the server-side listing
            var remoteId = listing.remoteId
            let fields = ListingFields(address: listing.address, title: listing.title.isEmpty ? nil : listing.title,
                                       description: listing.notes.isEmpty ? nil : listing.notes,
                                       price: listing.price, beds: listing.beds, baths: listing.baths)
            if let rid = remoteId {
                _ = try await api.updateListing(rid, fields)
            } else {
                let r = try await api.createListing(fields)
                remoteId = r.id
                store.mutate(id) { $0.remoteId = r.id }
            }
            guard let rid = remoteId else { return }

            // 2. manifest
            let folder = store.folder(for: id)
            let files = try await Task.detached(priority: .userInitiated) { try Self.manifest(of: folder) }.value
            struct FileIn: Encodable { let path: String; let size: Int64; let sha256: String }
            struct ManifestIn: Encodable { let files: [FileIn]; let rooms: [[String: String]] }
            struct UploadOut: Decodable {
                struct F: Decodable { let path: String; let size: Int64; let received: Int64 }
                let upload_id: String
                let files: [F]
            }
            let rooms = listing.rooms.map { ["name": $0.name, "folder": $0.folderName, "frames": "\($0.frameCount)",
                                             "coverage": String(format: "%.2f", $0.coverage)] }
            let up: UploadOut = try await api.send("POST", "listings/\(rid)/uploads",
                                                  body: ManifestIn(files: files.map { FileIn(path: $0.path, size: $0.size, sha256: $0.sha256) },
                                                                   rooms: rooms))
            var st = State(uploadId: up.upload_id, remoteId: rid, pending: [:])
            for f in up.files {
                st.totalBytes += f.size
                if f.received < f.size { st.pending[f.path] = f.size } else { st.baseBytes += f.size }
            }
            states[id] = st
            saveState(id)
            updateProgress(id, message: "Uploading")
            if st.pending.isEmpty { await finish(id); return }

            // 3. one background task per file
            for f in up.files where f.received < f.size {
                try schedule(id, path: f.path, from: f.received, size: f.size, folder: folder)
            }
        } catch {
            fail(id, error.localizedDescription)
        }
    }

    func cancel(_ id: UUID) {
        session.getAllTasks { tasks in
            for t in tasks where t.taskDescription?.hasPrefix(id.uuidString) == true { t.cancel() }
        }
        states[id] = nil
        clearState(id)
        progress[id] = nil
        store?.mutate(id) { $0.uploadState = .notStarted }
    }

    // MARK: scheduling

    private func schedule(_ id: UUID, path: String, from offset: Int64, size: Int64, folder: URL) throws {
        guard let st = states[id] else { return }
        var req = try APIClient.shared.request("PUT", "uploads/\(st.uploadId)/files/\(path)")
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        var source = folder.appendingPathComponent(path)
        if offset > 0 {
            // background tasks upload whole files, so write the missing tail to a temporary file
            req.setValue("bytes \(offset)-\(size - 1)/\(size)", forHTTPHeaderField: "Content-Range")
            source = try Self.tail(of: source, from: offset)
        }
        let task = session.uploadTask(with: req, fromFile: source)
        task.taskDescription = "\(id.uuidString)|\(path)"
        task.countOfBytesClientExpectsToSend = size - offset
        task.resume()
    }

    private func reschedule(_ id: UUID, paths: [String]) async {
        guard let store, var st = states[id] else { return }
        struct UploadOut: Decodable { struct F: Decodable { let path: String; let size: Int64; let received: Int64 }; let files: [F] }
        do {
            let server: UploadOut = try await APIClient.shared.send("GET", "uploads/\(st.uploadId)")
            let byPath = Dictionary(uniqueKeysWithValues: server.files.map { ($0.path, $0) })
            for p in paths {
                guard let f = byPath[p] else { continue }
                if f.received >= f.size { st.pending[p] = nil; continue }
                st.attempts[p, default: 0] += 1
                if st.attempts[p]! > 5 { states[id] = st; fail(id, "A file kept failing to upload: \(p)"); return }
                st.pending[p] = f.size
                states[id] = st
                try schedule(id, path: p, from: f.received, size: f.size, folder: store.folder(for: id))
            }
            states[id] = st
            saveState(id)
            if st.pending.isEmpty { await finish(id) }
        } catch {
            fail(id, error.localizedDescription)
        }
    }

    private func finish(_ id: UUID) async {
        guard let st = states[id] else { return }
        updateProgress(id, message: "Finishing")
        struct Done: Decodable { let listing: RemoteListing }
        do {
            let r: Done = try await APIClient.shared.send("POST", "uploads/\(st.uploadId)/complete")
            states[id] = nil
            clearState(id)
            progress[id] = nil
            store?.mutate(id) {
                $0.uploadState = .uploaded
                $0.uploadedAt = Date()
                $0.remoteStatus = r.listing.status
                $0.remoteStep = r.listing.job?.step
            }
            if UserDefaults.standard.bool(forKey: "deletePhotosAfterUpload") { store?.deletePhotos(of: id) }
        } catch let e as APIError where e.status == 422 || e.status == 409 {
            // damaged or missing files: the server reset them; send them again
            let extra = (try? await missingPaths(st)) ?? []
            await reschedule(id, paths: Array(Set(Array(st.pending.keys) + extra)))
        } catch {
            fail(id, error.localizedDescription)
        }
    }

    private func missingPaths(_ st: State) async throws -> [String] {
        struct UploadOut: Decodable { struct F: Decodable { let path: String; let size: Int64; let received: Int64 }; let files: [F] }
        let server: UploadOut = try await APIClient.shared.send("GET", "uploads/\(st.uploadId)")
        return server.files.filter { $0.received < $0.size }.map(\.path)
    }

    private func fail(_ id: UUID, _ message: String) {
        states[id] = nil
        progress[id] = nil
        store?.mutate(id) { $0.uploadState = .failed; $0.remoteError = message }
    }

    private func updateProgress(_ id: UUID, message: String? = nil) {
        guard let st = states[id] else { return }
        var p = progress[id] ?? Progress()
        let inFlight = taskBytes.values.reduce(0, +)
        let done = st.totalBytes - st.pending.values.reduce(0, +)
        p.sentBytes = min(st.totalBytes, done + inFlight)
        p.totalBytes = st.totalBytes
        p.filesLeft = st.pending.count
        if let message { p.message = message }
        progress[id] = p
    }

    // MARK: persistence

    private func stateURL(_ id: UUID) -> URL? { store?.folder(for: id).appendingPathComponent(".upload-state.json") }
    private func saveState(_ id: UUID) {
        guard let url = stateURL(id), let st = states[id] else { return }
        try? JSONEncoder().encode(st).write(to: url, options: .atomic)
    }
    private func loadState(_ id: UUID) -> State? {
        guard let url = stateURL(id), let d = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(State.self, from: d)
    }
    private func clearState(_ id: UUID) {
        if let url = stateURL(id) { try? FileManager.default.removeItem(at: url) }
    }

    // MARK: files

    struct ManifestFile { let path: String; let size: Int64; let sha256: String }

    nonisolated static func manifest(of folder: URL) throws -> [ManifestFile] {
        let fm = FileManager.default
        let e = fm.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey])
        var out: [ManifestFile] = []
        while let u = e?.nextObject() as? URL {
            let rv = try u.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard rv.isRegularFile == true else { continue }
            let rel = String(u.standardizedFileURL.path.dropFirst(folder.standardizedFileURL.path.count + 1))
            if rel.hasPrefix(".") || rel == "listing.json" || rel.contains("/.") { continue }
            out.append(ManifestFile(path: rel, size: Int64(rv.fileSize ?? 0), sha256: try sha256(u)))
        }
        // small files first so the scan is on the server before thousands of photos
        return out.sorted { $0.size < $1.size }
    }

    nonisolated static func sha256(_ url: URL) throws -> String {
        let fh = try FileHandle(forReadingFrom: url)
        defer { try? fh.close() }
        var h = SHA256()
        while let chunk = try fh.read(upToCount: 1 << 20), !chunk.isEmpty { h.update(data: chunk) }
        return h.finalize().map { String(format: "%02x", $0) }.joined()
    }

    nonisolated static func tail(of url: URL, from offset: Int64) throws -> URL {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let fh = try FileHandle(forReadingFrom: url)
        defer { try? fh.close() }
        try fh.seek(toOffset: UInt64(offset))
        try (fh.readToEnd() ?? Data()).write(to: tmp)
        return tmp
    }
}

extension UploadManager: URLSessionTaskDelegate, URLSessionDataDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                                totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let tid = task.taskIdentifier, desc = task.taskDescription
        Task { @MainActor in
            self.taskBytes[tid] = totalBytesSent
            if let id = desc.flatMap({ UUID(uuidString: String($0.prefix(36))) }) { self.updateProgress(id) }
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        let tid = task.taskIdentifier
        guard let desc = task.taskDescription, let bar = desc.firstIndex(of: "|"),
              let id = UUID(uuidString: String(desc[..<bar])) else { return }
        let path = String(desc[desc.index(after: bar)...])
        Task { @MainActor in
            self.taskBytes[tid] = nil
            guard var st = self.states[id] else { return }
            if error == nil && (200..<300).contains(status) {
                st.pending[path] = nil
                self.states[id] = st
                self.saveState(id)
                self.updateProgress(id)
                if st.pending.isEmpty { await self.finish(id) }
            } else if status == 401 {
                self.fail(id, "Please sign in again, then retry the upload")
            } else if (error as? URLError)?.code == .cancelled {
                return
            } else {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                await self.reschedule(id, paths: [path])
            }
        }
    }

    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor in
            self.backgroundCompletion?()
            self.backgroundCompletion = nil
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        Task { @MainActor in UploadManager.shared.backgroundCompletion = completionHandler }
    }
}
