import SwiftUI

struct ListingsView: View {
    @EnvironmentObject var store: ListingStore
    @EnvironmentObject var api: APIClient
    @EnvironmentObject var uploads: UploadManager
    @State private var newAddress = ""
    @State private var showingNew = false
    @State private var showingSettings = false
    @State private var path: [UUID] = []
    @State private var search = ""

    private var shown: [Listing] {
        search.isEmpty ? store.listings
            : store.listings.filter { $0.address.localizedCaseInsensitiveContains(search) || $0.title.localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                ForEach(shown) { l in
                    NavigationLink(value: l.id) { ListingRow(listing: l, progress: uploads.progress[l.id]) }
                }
                .onDelete { idx in idx.map { shown[$0] }.forEach(store.delete) }
            }
            .overlay {
                if store.listings.isEmpty {
                    ContentUnavailableView {
                        Label("No homes yet", systemImage: "house")
                    } description: {
                        Text("Tap + to start a listing, then scan it room by room.")
                    } actions: {
                        Button("New listing") { showingNew = true }.buttonStyle(.borderedProminent)
                    }
                }
            }
            .searchable(text: $search, prompt: "Search addresses")
            .navigationTitle("Listings")
            .navigationDestination(for: UUID.self) { id in ListingView(listingId: id) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showingSettings = true } label: { Image(systemName: "person.crop.circle") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showingNew = true } label: { Image(systemName: "plus") }
                }
            }
            .alert("New listing", isPresented: $showingNew) {
                TextField("Address", text: $newAddress)
                Button("Create") {
                    let l = store.create(address: newAddress.isEmpty ? "Untitled home" : newAddress)
                    newAddress = ""
                    path.append(l.id)
                }
                Button("Cancel", role: .cancel) {}
            } message: { Text("You can add price and details later.") }
            .sheet(isPresented: $showingSettings) { NavigationStack { SettingsView() } }
        }
    }
}

struct ListingRow: View {
    let listing: Listing
    let progress: UploadManager.Progress?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(listing.title.isEmpty ? listing.address : listing.title).font(.headline)
            HStack(spacing: 6) {
                Text("\(listing.rooms.count) room\(listing.rooms.count == 1 ? "" : "s")")
                Text("·")
                Text(listing.statusText).foregroundStyle(color)
            }
            .font(.subheadline).foregroundStyle(.secondary)
            if let progress {
                ProgressView(value: progress.fraction).tint(.accentColor)
            }
        }
        .padding(.vertical, 2)
    }

    private var color: Color {
        switch (listing.uploadState, listing.remoteStatus) {
        case (.failed, _), (_, "failed"): return .red
        case (.uploaded, "ready"): return .green
        default: return .secondary
        }
    }
}

struct SettingsView: View {
    @EnvironmentObject var api: APIClient
    @EnvironmentObject var store: ListingStore
    @Environment(\.dismiss) private var dismiss
    @AppStorage("allowCellular") private var allowCellular = false
    @AppStorage("deletePhotosAfterUpload") private var deletePhotos = false
    @AppStorage("skippedSignIn") private var skippedSignIn = false

    var body: some View {
        Form {
            Section("Account") {
                if let u = api.user {
                    LabeledContent("Name", value: u.name.isEmpty ? "—" : u.name)
                    LabeledContent("Email", value: u.email)
                    Button("Sign out", role: .destructive) { api.signOut(); skippedSignIn = false; dismiss() }
                } else {
                    Text("Not signed in")
                    Button("Sign in") { skippedSignIn = false; dismiss() }
                }
            }
            Section {
                Toggle("Upload over cellular", isOn: $allowCellular)
                Toggle("Delete photos after upload", isOn: $deletePhotos)
            } header: { Text("Uploads") } footer: {
                Text("A whole house is usually 1 to 3 GB. Room scans are always kept so you can re-upload them.")
            }
            Section("Storage") {
                let total = store.listings.reduce(Int64(0)) { $0 + store.bytesOnDisk($1.id) }
                LabeledContent("Used by scans", value: ByteCountFormatter.string(fromByteCount: total, countStyle: .file))
            }
            Section {
                NavigationLink("Server") { ServerSettings() }
                LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0")
            }
            Section("Scanning tips") {
                Text("Turn on every light and open the blinds.")
                Text("Walk slowly along the walls; point at each corner and doorway.")
                Text("Close doors you don't want scanned through, then open them for the next room.")
                Text("Scan every room in one visit if you can. If you come back later, start by pointing at a room you already scanned.")
            }
        }
        .navigationTitle("Settings")
        .toolbar { Button("Done") { dismiss() } }
    }
}
