import Foundation

/// A home being captured. Everything for a listing lives in Documents/listings/<id>/.
struct Listing: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var address: String
    var createdAt: Date = Date()
    var rooms: [RoomRecord] = []
    var remoteId: String?            // id the server gave this listing after upload
    var uploadState: UploadState = .notStarted

    enum UploadState: String, Codable { case notStarted, uploading, uploaded, failed }
}

/// One scanned room: a RoomPlan result plus the photo frames recorded while scanning.
struct RoomRecord: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var name: String
    var capturedAt: Date = Date()
    var frameCount: Int = 0
    var coverage: Double = 0         // share of 360 degrees the camera looked at, 0...1
    var warnings: [String] = []

    /// Folder name inside the listing folder, e.g. "rooms/1-kitchen".
    func folder(index: Int) -> String {
        let slug = name.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
        return "rooms/\(index + 1)-\(slug)"
    }
}

/// Suggested room names, in the order a realtor usually walks a house.
let suggestedRoomNames = [
    "Entry", "Living room", "Dining room", "Kitchen", "Family room", "Powder room",
    "Primary bedroom", "Primary bath", "Bedroom 2", "Bedroom 3", "Bathroom", "Hall",
    "Office", "Laundry", "Basement", "Garage", "Other",
]

@MainActor
final class ListingStore: ObservableObject {
    @Published private(set) var listings: [Listing] = []

    static var root: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("listings")
    }

    init() { load() }

    func folder(for listing: Listing) -> URL {
        Self.root.appendingPathComponent(listing.id.uuidString)
    }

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

    func delete(_ listing: Listing) {
        try? FileManager.default.removeItem(at: folder(for: listing))
        listings.removeAll { $0.id == listing.id }
    }

    private func save(_ listing: Listing) {
        let dir = folder(for: listing)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        enc.dateEncodingStrategy = .iso8601
        try? enc.encode(listing).write(to: dir.appendingPathComponent("listing.json"))
    }

    private func load() {
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.root, withIntermediateDirectories: true)
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        let dirs = (try? fm.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: nil)) ?? []
        listings = dirs.compactMap { dir in
            guard let data = try? Data(contentsOf: dir.appendingPathComponent("listing.json")) else { return nil }
            return try? dec.decode(Listing.self, from: data)
        }.sorted { $0.createdAt > $1.createdAt }
    }
}
