import SwiftUI

struct AuthView: View {
    @EnvironmentObject var api: APIClient
    var onSkip: () -> Void

    @State private var creating = false
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var busy = false
    @State private var error: String?
    @State private var showServer = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Image(systemName: "house.and.flag.fill").font(.system(size: 40)).foregroundStyle(.tint)
                        Text("Walkthru").font(.largeTitle.bold())
                        Text("Scan a home room by room. Your clients get a 3D tour they can walk, furnish and redesign.")
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 8)
                }
                Section(creating ? "Create your account" : "Sign in") {
                    if creating {
                        TextField("Your name", text: $name).textContentType(.name)
                    }
                    TextField("Email", text: $email)
                        .textContentType(.emailAddress).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Password (8+ characters)", text: $password)
                        .textContentType(creating ? .newPassword : .password)
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
                Section {
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack {
                            Text(creating ? "Create account" : "Sign in").bold()
                            Spacer()
                            if busy { ProgressView() }
                        }
                    }
                    .disabled(busy || email.isEmpty || password.count < 8)
                    Button(creating ? "I already have an account" : "Create an account") { creating.toggle(); error = nil }
                }
                Section {
                    Button("Try it without an account", action: onSkip)
                    Button("Server settings") { showServer = true }
                } footer: {
                    Text("Without an account you can scan and review rooms on this device; sign in to upload and share tours.")
                }
            }
            .sheet(isPresented: $showServer) { NavigationStack { ServerSettings() } }
        }
    }

    private func submit() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            if creating { try await api.signUp(name: name, email: email, password: password) }
            else { try await api.signIn(email: email, password: password) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct ServerSettings: View {
    @EnvironmentObject var api: APIClient
    @Environment(\.dismiss) private var dismiss
    @State private var url = ""

    var body: some View {
        Form {
            Section {
                TextField("http://localhost:8000", text: $url)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            } header: { Text("Server") } footer: {
                Text("For testing, use your computer's address on the same Wi-Fi, e.g. http://192.168.1.20:8000")
            }
        }
        .navigationTitle("Server")
        .toolbar { Button("Save") { api.serverURL = url; dismiss() } }
        .onAppear { url = api.serverURL }
    }
}
