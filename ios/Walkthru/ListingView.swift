import SwiftUI

/// One listing: the rooms scanned so far, "Scan a room", and "Finish and upload".
struct ListingView: View {
    let listingId: UUID
    @EnvironmentObject var store: ListingStore
    @AppStorage("serverURL") private var serverURL = "http://192.168.1.10:8000"
    @StateObject private var scan = HouseScan()
    @State private var choosingRoom = false
    @State private var scanning: String?          // room name being scanned
    @State private var status: String?
    @State private var busy = false

    private var listing: Listing? { store.listings.first { $0.id == listingId } }

    var body: some View {
        if let listing {
            List {
                Section {
                    ForEach(Array(listing.rooms.enumerated()), id: \.element.id) { _, room in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(room.name).font(.headline)
                                Spacer()
                                Image(systemName: room.warnings.isEmpty ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                    .foregroundStyle(room.warnings.isEmpty ? .green : .orange)
                            }
                            Text("\(room.frameCount) photos · \(Int(room.coverage * 100))% of the room seen")
                                .font(.subheadline).foregroundStyle(.secondary)
                            ForEach(room.warnings, id: \.self) { Text($0).font(.caption).foregroundStyle(.orange) }
                        }
                    }
                } header: {
                    Text("Rooms")
                } footer: {
                    Text("Scan every room in one go without closing the app, so the rooms join up into one house.")
                }

                Section {
                    Button { choosingRoom = true } label: {
                        Label(isDemoMode ? "Add a demo room" : "Scan a room", systemImage: "viewfinder")
                    }
                    Button {
                        Task { await finishAndUpload(listing) }
                    } label: {
                        Label("Finish and upload", systemImage: "icloud.and.arrow.up")
                    }
                    .disabled(listing.rooms.isEmpty || busy)
                }
                if isDemoMode {
                    Section { Text("Demo mode: this device has no LiDAR scanner, so rooms are filled from a sample scan. Uploads work as normal.") .font(.footnote) }
                }
                if let status { Section("Status") { Text(status) } }
            }
            .navigationTitle(listing.address)
            .confirmationDialog("Which room?", isPresented: $choosingRoom) {
                ForEach(suggestedRoomNames, id: \.self) { name in
                    Button(name) { if isDemoMode { addDemoRoom(name, to: listing) } else { scanning = name } }
                }
            }
            .fullScreenCover(item: Binding(get: { scanning.map(RoomName.init) }, set: { scanning = $0?.id })) { room in
                let index = listing.rooms.count
                let folder = store.folder(for: listing).appendingPathComponent(RoomRecord(name: room.id).folder(index: index))
                RoomCaptureScreen(roomName: room.id, folder: folder, scan: scan) { record in
                    if let record {
                        var l = listing
                        l.rooms.append(record)
                        store.update(l)
                    }
                    scanning = nil
                }
            }
        }
    }

    /// Demo mode: copy the bundled sample scan in as if this room had been scanned.
    private func addDemoRoom(_ name: String, to listing: Listing) {
        let index = listing.rooms.count
        var record = RoomRecord(name: name)
        let folder = store.folder(for: listing).appendingPathComponent(record.folder(index: index))
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let src = Bundle.main.url(forResource: "DemoScan", withExtension: "json") {
            try? FileManager.default.copyItem(at: src, to: folder.appendingPathComponent("room.json"))
        }
        record.coverage = 1
        record.warnings = ["Demo room (sample scan, no photos)"]
        var l = listing
        l.rooms.append(record)
        store.update(l)
    }

    private func finishAndUpload(_ listing: Listing) async {
        busy = true
        defer { busy = false }
        let folder = store.folder(for: listing)
        if isDemoMode {
            status = "Demo mode: uploading the sample scan."
        } else if scan.rooms.isEmpty {
            status = "Rooms from an earlier session can't be joined automatically; uploading them separately."
        } else {
            status = "Joining \(scan.rooms.count) rooms into one house…"
            do { _ = try await HouseExport.build(rooms: scan.rooms, to: folder) }
            catch { status = "Couldn't join the rooms (\(error.localizedDescription)); uploading them separately." }
        }
        guard let url = URL(string: serverURL) else { status = "The server address isn't valid"; return }
        var l = listing
        l.uploadState = .uploading
        store.update(l)
        do {
            let id = try await Uploader(server: url).upload(listing: l, folder: folder) { p in
                Task { @MainActor in status = "Uploading \(p.sent) of \(p.total) files" }
            }
            l.remoteId = id
            l.uploadState = .uploaded
            status = "Uploaded. The tour will be at \(url.absoluteString)/tours/\(id)/"
        } catch {
            l.uploadState = .failed
            status = "Upload failed: \(error.localizedDescription)"
        }
        store.update(l)
    }
}

private struct RoomName: Identifiable { let id: String }
