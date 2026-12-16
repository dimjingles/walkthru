import SwiftUI

struct ListingsView: View {
    @EnvironmentObject var store: ListingStore
    @AppStorage("serverURL") private var serverURL = "http://192.168.1.10:8000"
    @State private var newAddress = ""
    @State private var showingNew = false
    @State private var path: [Listing] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    ForEach(store.listings) { l in
                        NavigationLink(value: l) {
                            VStack(alignment: .leading) {
                                Text(l.address).font(.headline)
                                Text("\(l.rooms.count) rooms · \(l.uploadState.rawValue)")
                                    .font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .onDelete { idx in idx.map { store.listings[$0] }.forEach(store.delete) }
                } footer: {
                    if store.listings.isEmpty {
                        Text("Tap + to start scanning a home. You'll walk it room by room.")
                    }
                }
                Section("Test server") {
                    TextField("Server address", text: $serverURL)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            .navigationTitle("Listings")
            .navigationDestination(for: Listing.self) { l in ListingView(listingId: l.id) }
            .toolbar {
                Button { showingNew = true } label: { Image(systemName: "plus") }
            }
            .alert("New listing", isPresented: $showingNew) {
                TextField("Address", text: $newAddress)
                Button("Create") {
                    let l = store.create(address: newAddress.isEmpty ? "Untitled home" : newAddress)
                    newAddress = ""
                    path.append(l)
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }
}
