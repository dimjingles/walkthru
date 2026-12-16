import QuickLook
import RoomPlan
import SwiftUI

/// One listing: status, details, the rooms scanned so far, scanning, and uploading.
struct ListingView: View {
    let listingId: UUID
    @EnvironmentObject var store: ListingStore
    @EnvironmentObject var api: APIClient
    @EnvironmentObject var uploads: UploadManager
    @Environment(\.openURL) private var openURL
    @StateObject private var scan = HouseScan()
    @State private var choosingRoom = false
    @State private var customName = ""
    @State private var askingCustomName = false
    @State private var scanning: ScanTarget?
    @State private var editingDetails = false
    @State private var preparing: String?
    @State private var errorText: String?
    @State private var shareItem: ShareItem?

    private var listing: Listing? { store.listing(listingId) }
    private var folder: URL { store.folder(for: listingId) }

    var body: some View {
        if let listing {
            List {
                StatusSection(listing: listing, progress: uploads.progress[listingId], preparing: preparing,
                              onUpload: { Task { await finishAndUpload() } },
                              onCancel: { uploads.cancel(listingId) },
                              onShare: { Task { await share() } },
                              onOpenTour: { Task { await openTour() } })

                Section {
                    Button { editingDetails = true } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(listing.address).font(.headline).foregroundStyle(.primary)
                            Text(detailLine(listing)).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                } header: { Text("Details") }

                Section {
                    ForEach(listing.rooms) { room in
                        NavigationLink {
                            RoomDetailView(listingId: listingId, roomId: room.id, onRescan: { rescan(room) })
                        } label: { RoomRow(room: room) }
                    }
                    .onDelete { idx in idx.map { listing.rooms[$0] }.forEach { store.deleteRoom($0, from: listingId) } }
                    .onMove { from, to in store.mutate(listingId) { $0.rooms.move(fromOffsets: from, toOffset: to) } }

                    Button { choosingRoom = true } label: {
                        Label(isDemoMode ? "Add a demo room" : "Scan a room", systemImage: "viewfinder")
                    }
                    .disabled(uploads.isUploading(listingId))
                } header: {
                    Text("Rooms")
                } footer: {
                    if isDemoMode {
                        Text("Demo mode: this device has no LiDAR scanner, so rooms are filled from a sample scan. Everything else works as normal.")
                    } else if listing.hasWorldMap && !scan.started {
                        Text("To add rooms, start by pointing at a room you already scanned so the new scans line up.")
                    } else {
                        Text("Scan every room in one visit if you can, so the rooms join up into one house.")
                    }
                }
            }
            .navigationTitle(listing.title.isEmpty ? "Listing" : listing.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { EditButton() }
            .refreshable { await refreshRemote() }
            .task(id: listing.remoteStatus) { await pollWhileProcessing() }
            .confirmationDialog("Which room?", isPresented: $choosingRoom) {
                ForEach(suggestedRoomNames, id: \.self) { name in Button(name) { startScan(name) } }
                Button("Other…") { askingCustomName = true }
            }
            .alert("Room name", isPresented: $askingCustomName) {
                TextField("e.g. Sunroom", text: $customName)
                Button("Scan") { startScan(customName.isEmpty ? "Room" : customName); customName = "" }
                Button("Cancel", role: .cancel) {}
            }
            .alert("Something went wrong", isPresented: Binding(get: { errorText != nil }, set: { if !$0 { errorText = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(errorText ?? "") }
            .sheet(isPresented: $editingDetails) { NavigationStack { DetailsEditor(listingId: listingId) } }
            .sheet(item: $shareItem) { item in ShareSheet(items: [item.url]) }
            .fullScreenCover(item: $scanning) { target in
                RoomCaptureScreen(roomName: target.name, folder: folder.appendingPathComponent(target.record.folder),
                                  listingFolder: folder, scan: scan) { captured, stats, duration in
                    scanning = nil
                    guard let captured else { return }
                    Task { await saveRoom(target, captured: captured, stats: stats, duration: duration) }
                }
            }
        } else {
            ContentUnavailableView("Listing not found", systemImage: "house.slash")
        }
    }

    // MARK: actions

    private func startScan(_ name: String, replacing: RoomRecord? = nil) {
        guard let listing else { return }
        if isDemoMode { addDemoRoom(name); return }
        let record = RoomRecord(name: name, index: listing.rooms.count)
        scanning = ScanTarget(name: name, record: record, replacing: replacing)
    }

    private func rescan(_ room: RoomRecord) { startScan(room.name, replacing: room) }

    private func saveRoom(_ target: ScanTarget, captured: CapturedRoom, stats: FrameRecorder.Stats, duration: TimeInterval) async {
        var r = target.record
        r.frameCount = stats.saved
        r.coverage = stats.coverage
        r.duration = duration
        r.walls = captured.walls.count
        r.doors = captured.doors.count
        r.windows = captured.windows.count
        r.objects = captured.objects.count
        r.story = captured.story
        if stats.coverage < 0.75 { r.warnings.append("Only \(Int(stats.coverage * 100))% of the room was looked at") }
        if stats.saved < 40 { r.warnings.append("Few photos (\(stats.saved)); the photoreal tour may have gaps") }
        if captured.walls.count < 3 { r.warnings.append("Few walls were found; try scanning this room again") }
        if stats.skippedFast > stats.saved / 3 { r.warnings.append("Many photos were blurry from moving fast") }
        let saved = await scan.saveWorldMap(to: folder)
        let dir = folder
        store.mutate(listingId) { l in
            if let old = target.replacing, let i = l.rooms.firstIndex(where: { $0.id == old.id }) {
                try? FileManager.default.removeItem(at: dir.appendingPathComponent(old.folder))
                l.rooms[i] = r
            } else {
                l.rooms.append(r)
            }
            l.hasWorldMap = l.hasWorldMap || saved
            if l.uploadState == .uploaded { l.uploadState = .notStarted }   // new data to send
        }
    }

    private func addDemoRoom(_ name: String) {
        guard let listing else { return }
        var record = RoomRecord(name: name, index: listing.rooms.count)
        let dir = folder.appendingPathComponent(record.folder)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let src = Bundle.main.url(forResource: "DemoScan", withExtension: "json") {
            try? FileManager.default.copyItem(at: src, to: dir.appendingPathComponent("room.json"))
        }
        record.coverage = 1
        record.walls = 5
        record.doors = 2
        record.windows = 3
        record.objects = 7
        record.isDemo = true
        record.warnings = ["Demo room: sample scan, no photos"]
        store.mutate(listingId) { $0.rooms.append(record) }
    }

    private func finishAndUpload() async {
        guard let listing else { return }
        guard api.isSignedIn else { errorText = "Sign in (the person icon on the Listings screen) to upload and share tours."; return }
        let real = listing.rooms.filter { !$0.isDemo }
        if real.count > 1 {
            preparing = "Joining \(real.count) rooms into one house…"
            do {
                let rooms = HouseExport.savedRooms(in: folder, rooms: listing.rooms)
                _ = try await HouseExport.build(rooms: rooms, to: folder)
            } catch {
                // the server can still build the house from each room's own scan
                try? FileManager.default.removeItem(at: folder.appendingPathComponent("structure.json"))
            }
        }
        preparing = nil
        await uploads.start(listingId: listingId)
    }

    private func share() async {
        guard let rid = listing?.remoteId else { return }
        do {
            if let s = try await api.share(rid), let url = URL(string: s) {
                store.mutate(listingId) { $0.shareURL = s }
                shareItem = ShareItem(url: url)
            }
        } catch { errorText = error.localizedDescription }
    }

    private func refreshRemote() async {
        guard let rid = listing?.remoteId, api.isSignedIn else { return }
        if let r = try? await api.listing(rid) {
            store.mutate(listingId) {
                $0.remoteStatus = r.status
                $0.remoteStep = r.job?.step
                $0.remoteError = r.error
                $0.shareURL = r.share_url ?? $0.shareURL
                $0.viewerURL = r.viewer_url
            }
        }
    }

    /// The tour link carries a key that expires (24 h by default), so fetch a fresh one before opening it.
    private func openTour() async {
        await refreshRemote()
        guard let v = listing?.viewerURL.flatMap(URL.init(string:)) else {
            errorText = "Couldn't reach the server to open the tour. Check your connection and try again."
            return
        }
        openURL(v)
    }

    private func pollWhileProcessing() async {
        while !Task.isCancelled, let l = listing, l.uploadState == .uploaded,
              l.remoteStatus == "processing" || l.remoteStatus == "uploading" {
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            await refreshRemote()
        }
    }

    private func detailLine(_ l: Listing) -> String {
        var parts: [String] = []
        if let p = l.price { parts.append(p.formatted(.currency(code: Locale.current.currency?.identifier ?? "USD").precision(.fractionLength(0)))) }
        if let b = l.beds { parts.append("\(b.formatted()) bd") }
        if let b = l.baths { parts.append("\(b.formatted()) ba") }
        return parts.isEmpty ? "Add price, beds and baths" : parts.joined(separator: " · ")
    }
}

struct ScanTarget: Identifiable {
    var id: UUID { record.id }
    let name: String
    let record: RoomRecord
    let replacing: RoomRecord?
}

struct ShareItem: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

// MARK: - pieces

struct StatusSection: View {
    let listing: Listing
    let progress: UploadManager.Progress?
    let preparing: String?
    let onUpload: () -> Void
    let onCancel: () -> Void
    let onShare: () -> Void
    let onOpenTour: () -> Void

    var body: some View {
        Section {
            if let preparing {
                HStack { ProgressView(); Text(preparing) }
            } else if let p = progress {
                VStack(alignment: .leading, spacing: 6) {
                    Text(p.message).font(.headline)
                    ProgressView(value: p.fraction)
                    Text("\(ByteCountFormatter.string(fromByteCount: p.sentBytes, countStyle: .file)) of \(ByteCountFormatter.string(fromByteCount: p.totalBytes, countStyle: .file)) · \(p.filesLeft) files left")
                        .font(.caption).foregroundStyle(.secondary)
                    Text("You can leave the app; the upload continues in the background.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Button("Cancel upload", role: .destructive, action: onCancel)
            } else {
                Label(listing.statusText, systemImage: icon).foregroundStyle(color)
                if let e = listing.remoteError { Text(e).font(.footnote).foregroundStyle(.red) }
                if listing.remoteStatus == "ready" && listing.uploadState == .uploaded {
                    if listing.viewerURL != nil {
                        Button(action: onOpenTour) { Label("Open the tour", systemImage: "safari") }
                    }
                    Button(action: onShare) { Label("Share with clients", systemImage: "square.and.arrow.up") }
                } else if !listing.rooms.isEmpty && listing.uploadState != .uploaded {
                    Button(action: onUpload) {
                        Label(listing.uploadState == .failed ? "Try the upload again" : "Finish and upload",
                              systemImage: "icloud.and.arrow.up")
                    }
                }
            }
        } header: { Text("Status") }
    }

    private var icon: String {
        switch (listing.uploadState, listing.remoteStatus) {
        case (.uploaded, "ready"): return "checkmark.seal.fill"
        case (.failed, _), (_, "failed"): return "exclamationmark.triangle.fill"
        case (.uploaded, _): return "gearshape.2"
        default: return "tray"
        }
    }

    private var color: Color {
        switch (listing.uploadState, listing.remoteStatus) {
        case (.uploaded, "ready"): return .green
        case (.failed, _), (_, "failed"): return .red
        default: return .primary
        }
    }
}

struct RoomRow: View {
    let room: RoomRecord
    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().stroke(badge.opacity(0.3), lineWidth: 4)
                Circle().trim(from: 0, to: Double(room.quality) / 100).stroke(badge, lineWidth: 4).rotationEffect(.degrees(-90))
                Text("\(room.quality)").font(.caption2.bold().monospacedDigit())
            }
            .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 3) {
                Text(room.name).font(.headline)
                Text("\(room.frameCount) photos · \(Int(room.coverage * 100))% seen · \(room.walls) walls")
                    .font(.subheadline).foregroundStyle(.secondary)
                if let w = room.warnings.first { Text(w).font(.caption).foregroundStyle(.orange) }
            }
        }
    }
    private var badge: Color { room.quality >= 80 ? .green : room.quality >= 50 ? .orange : .red }
}

struct RoomDetailView: View {
    let listingId: UUID
    let roomId: UUID
    let onRescan: () -> Void
    @EnvironmentObject var store: ListingStore
    @Environment(\.dismiss) private var dismiss
    @State private var previewURL: URL?
    @State private var name = ""

    private var room: RoomRecord? { store.listing(listingId)?.rooms.first { $0.id == roomId } }

    var body: some View {
        if let room {
            let dir = store.folder(for: listingId).appendingPathComponent(room.folder)
            let usdz = dir.appendingPathComponent("room.usdz")
            Form {
                Section("Name") {
                    TextField("Room name", text: $name)
                        .onSubmit { rename() }
                }
                Section("Scan") {
                    LabeledContent("Quality", value: "\(room.quality) / 100")
                    LabeledContent("Photos", value: "\(room.frameCount)")
                    LabeledContent("Room seen", value: "\(Int(room.coverage * 100))%")
                    LabeledContent("Walls, doors, windows", value: "\(room.walls), \(room.doors), \(room.windows)")
                    LabeledContent("Furniture and fixtures found", value: "\(room.objects)")
                    if room.duration > 0 {
                        LabeledContent("Scan time", value: "\(Int(room.duration) / 60) min \(Int(room.duration) % 60) s")
                    }
                    LabeledContent("Scanned", value: room.capturedAt.formatted(date: .abbreviated, time: .shortened))
                }
                if !room.warnings.isEmpty {
                    Section("Things to check") { ForEach(room.warnings, id: \.self) { Text($0) } }
                }
                Section {
                    if FileManager.default.fileExists(atPath: usdz.path) {
                        Button { previewURL = usdz } label: { Label("View the room in 3D", systemImage: "cube") }
                    }
                    if !isDemoMode {
                        Button { dismiss(); onRescan() } label: { Label("Scan this room again", systemImage: "arrow.clockwise") }
                    }
                    Button(role: .destructive) { store.deleteRoom(room, from: listingId); dismiss() } label: {
                        Label("Delete room", systemImage: "trash")
                    }
                }
            }
            .navigationTitle(room.name)
            .onAppear { name = room.name }
            .onDisappear { rename() }
            .quickLookPreview($previewURL)
        }
    }

    private func rename() {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        store.mutate(listingId) { l in
            if let i = l.rooms.firstIndex(where: { $0.id == roomId }), l.rooms[i].name != n { l.rooms[i].name = n }
        }
    }
}

struct DetailsEditor: View {
    let listingId: UUID
    @EnvironmentObject var store: ListingStore
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var title = ""
    @State private var notes = ""
    @State private var price: Double?
    @State private var beds: Double?
    @State private var baths: Double?
    @State private var saving = false

    var body: some View {
        Form {
            Section("Home") {
                TextField("Address", text: $address)
                TextField("Title (optional), e.g. Sunny semi near the park", text: $title)
            }
            Section("Listing") {
                TextField("Price", value: $price, format: .number).keyboardType(.decimalPad)
                TextField("Bedrooms", value: $beds, format: .number).keyboardType(.decimalPad)
                TextField("Bathrooms", value: $baths, format: .number).keyboardType(.decimalPad)
            }
            Section("Description") {
                TextField("What clients should know", text: $notes, axis: .vertical).lineLimit(4...12)
            }
        }
        .navigationTitle("Details")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }.disabled(saving)
            }
        }
        .onAppear {
            guard let l = store.listing(listingId) else { return }
            address = l.address; title = l.title; notes = l.notes
            price = l.price; beds = l.beds; baths = l.baths
        }
    }

    private func save() async {
        saving = true
        store.mutate(listingId) {
            $0.address = address; $0.title = title; $0.notes = notes
            $0.price = price; $0.beds = beds; $0.baths = baths
        }
        if let rid = store.listing(listingId)?.remoteId, api.isSignedIn {
            _ = try? await api.updateListing(rid, ListingFields(address: address, title: title, description: notes,
                                                                price: price, beds: beds, baths: baths))
        }
        saving = false
        dismiss()
    }
}

struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}
