import Foundation

/// A home being captured. Everything for a listing lives in Documents/listings/<id>/.
struct Listing: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var address: String
    var title: String = ""
    var notes: String = ""
    var price: Double?
    var beds: Double?
    var baths: Double?
    var createdAt: Date = Date()
    var rooms: [RoomRecord] = []
    var remoteId: String?            // id the server gave this listing
    var uploadState: UploadState = .notStarted
    var uploadedAt: Date?
    var remoteStatus: String?        // draft | uploading | processing | ready | failed
    var remoteStep: String?
    var remoteError: String?
    var shareURL: String?
    var viewerURL: String?
    var hasWorldMap: Bool = false    // a saved ARWorldMap lets a later session continue in the same coordinates

    enum UploadState: String, Codable { case notStarted, uploading, uploaded, failed }

    var statusText: String {
        switch uploadState {
        case .notStarted: return rooms.isEmpty ? "No rooms yet" : "Not uploaded"
        case .uploading: return "Uploading"
        case .failed: return "Upload failed"
        case .uploaded:
            switch remoteStatus {
            case "ready": return "Tour ready"
            case "failed": return "Processing failed"
            case "processing", "uploading": return remoteStep.map { "Processing: \($0)" } ?? "Processing"
            default: return "Uploaded"
            }
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id, address, title, notes, price, beds, baths, createdAt, rooms, remoteId, uploadState, uploadedAt,
             remoteStatus, remoteStep, remoteError, shareURL, viewerURL, hasWorldMap
    }

    init(address: String) { self.address = address }

    // Tolerant decoding so listings saved by older builds still open.
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(UUID.self, forKey: .id)
        address = try c.decode(String.self, forKey: .address)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        notes = try c.decodeIfPresent(String.self, forKey: .notes) ?? ""
        price = try c.decodeIfPresent(Double.self, forKey: .price)
        beds = try c.decodeIfPresent(Double.self, forKey: .beds)
        baths = try c.decodeIfPresent(Double.self, forKey: .baths)
        createdAt = try c.decodeIfPresent(Date.self, forKey: .createdAt) ?? Date()
        rooms = try c.decodeIfPresent([RoomRecord].self, forKey: .rooms) ?? []
        remoteId = try c.decodeIfPresent(String.self, forKey: .remoteId)
        uploadState = try c.decodeIfPresent(UploadState.self, forKey: .uploadState) ?? .notStarted
        uploadedAt = try c.decodeIfPresent(Date.self, forKey: .uploadedAt)
        remoteStatus = try c.decodeIfPresent(String.self, forKey: .remoteStatus)
        remoteStep = try c.decodeIfPresent(String.self, forKey: .remoteStep)
        remoteError = try c.decodeIfPresent(String.self, forKey: .remoteError)
        shareURL = try c.decodeIfPresent(String.self, forKey: .shareURL)
        viewerURL = try c.decodeIfPresent(String.self, forKey: .viewerURL)
        hasWorldMap = try c.decodeIfPresent(Bool.self, forKey: .hasWorldMap) ?? false
    }
}

/// One scanned room: a RoomPlan result plus the photo frames recorded while scanning.
struct RoomRecord: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var name: String
    var folderName: String = ""      // e.g. "3-kitchen-1a2b"; stable even if the room is renamed
    var capturedAt: Date = Date()
    var frameCount: Int = 0
    var coverage: Double = 0         // share of 360 degrees the camera looked at, 0...1
    var duration: TimeInterval = 0
    var walls: Int = 0
    var doors: Int = 0
    var windows: Int = 0
    var objects: Int = 0
    var story: Int = 0
    var warnings: [String] = []
    var isDemo: Bool = false

    var folder: String { "rooms/\(folderName)" }

    static func makeFolderName(index: Int, name: String) -> String {
        let slug = name.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return "\(index + 1)-\(slug.isEmpty ? "room" : slug)-\(UUID().uuidString.prefix(4).lowercased())"
    }

    /// A rough 0...100 quality score shown to the realtor after each room.
    var quality: Int {
        var q = 100.0
        q -= max(0, 0.85 - coverage) * 120
        if frameCount < 40 { q -= Double(40 - frameCount) }
        if walls < 3 { q -= 30 }
        return max(0, min(100, Int(q.rounded())))
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, folderName, capturedAt, frameCount, coverage, duration, walls, doors, windows, objects, story, warnings, isDemo
    }

    init(name: String, index: Int) {
        self.name = name
        self.folderName = Self.makeFolderName(index: index, name: name)
    }

    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(UUID.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        folderName = try c.decodeIfPresent(String.self, forKey: .folderName) ?? "1-room"
        capturedAt = try c.decodeIfPresent(Date.self, forKey: .capturedAt) ?? Date()
        frameCount = try c.decodeIfPresent(Int.self, forKey: .frameCount) ?? 0
        coverage = try c.decodeIfPresent(Double.self, forKey: .coverage) ?? 0
        duration = try c.decodeIfPresent(TimeInterval.self, forKey: .duration) ?? 0
        walls = try c.decodeIfPresent(Int.self, forKey: .walls) ?? 0
        doors = try c.decodeIfPresent(Int.self, forKey: .doors) ?? 0
        windows = try c.decodeIfPresent(Int.self, forKey: .windows) ?? 0
        objects = try c.decodeIfPresent(Int.self, forKey: .objects) ?? 0
        story = try c.decodeIfPresent(Int.self, forKey: .story) ?? 0
        warnings = try c.decodeIfPresent([String].self, forKey: .warnings) ?? []
        isDemo = try c.decodeIfPresent(Bool.self, forKey: .isDemo) ?? false
    }
}

/// Suggested room names, in the order a realtor usually walks a house.
let suggestedRoomNames = [
    "Entry", "Living room", "Dining room", "Kitchen", "Family room", "Powder room",
    "Primary bedroom", "Primary bath", "Bedroom 2", "Bedroom 3", "Bathroom", "Hall",
    "Office", "Laundry", "Basement", "Garage",
]

@MainActor
final class ListingStore: ObservableObject {
    @Published private(set) var listings: [Listing] = []

    static var root: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("listings")
    }

    init() { load() }

    func listing(_ id: UUID) -> Listing? { listings.first { $0.id == id } }

    func folder(for listing: Listing) -> URL { folder(for: listing.id) }
    func folder(for id: UUID) -> URL { Self.root.appendingPathComponent(id.uuidString) }

    func create(address: String) -> Listing {
        let l = Listing(address: address)
        listings.insert(l, at: 0)
        save(l)
        return l
    }

    func update(_ listing: Listing) {
        if let i = listings.firstIndex(where: { $0.id == listing.id }) { listings[i] = listing }
        save(listing)
    }

    func mutate(_ id: UUID, _ change: (inout Listing) -> Void) {
        guard var l = listing(id) else { return }
        change(&l)
        update(l)
    }

    func delete(_ listing: Listing) {
        try? FileManager.default.removeItem(at: folder(for: listing))
        listings.removeAll { $0.id == listing.id }
    }

    func deleteRoom(_ room: RoomRecord, from id: UUID) {
        try? FileManager.default.removeItem(at: folder(for: id).appendingPathComponent(room.folder))
        mutate(id) { $0.rooms.removeAll { $0.id == room.id } }
    }

    /// Frees space after a successful upload: keeps the scans (small), drops photos and depth.
    func deletePhotos(of id: UUID) {
        let fm = FileManager.default
        guard let l = listing(id) else { return }
        for r in l.rooms {
            let dir = folder(for: id).appendingPathComponent(r.folder)
            try? fm.removeItem(at: dir.appendingPathComponent("frames"))
            try? fm.removeItem(at: dir.appendingPathComponent("depth"))
        }
    }

    func bytesOnDisk(_ id: UUID) -> Int64 {
        let e = FileManager.default.enumerator(at: folder(for: id), includingPropertiesForKeys: [.fileSizeKey])
        var total: Int64 = 0
        while let u = e?.nextObject() as? URL {
            total += Int64((try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        }
        return total
    }

    private func save(_ listing: Listing) {
        let dir = folder(for: listing)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        enc.dateEncodingStrategy = .iso8601
        try? enc.encode(listing).write(to: dir.appendingPathComponent("listing.json"), options: .atomic)
    }

    private func load() {
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.root, withIntermediateDirectories: true)
        // keep scans out of iCloud backups: they can be gigabytes
        var root = Self.root
        var rv = URLResourceValues()
        rv.isExcludedFromBackup = true
        try? root.setResourceValues(rv)
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        let dirs = (try? fm.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: nil)) ?? []
        listings = dirs.compactMap { dir in
            guard let data = try? Data(contentsOf: dir.appendingPathComponent("listing.json")) else { return nil }
            return try? dec.decode(Listing.self, from: data)
        }.sorted { $0.createdAt > $1.createdAt }
    }
}
