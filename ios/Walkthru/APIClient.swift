import Foundation

/// Talks to the Walkthru server's /api/v1. Errors carry the server's own message ("Email or password is wrong").
struct APIError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

struct RemoteUser: Codable, Equatable {
    var id: String
    var email: String
    var name: String
    var role: String
    var brokerage: String
    var phone: String
}

struct RemoteListing: Codable, Equatable {
    struct Job: Codable, Equatable { var state: String; var step: String; var attempts: Int }
    struct Summary: Codable, Equatable {
        var rooms: [String]?
        var sqft: Double?
        var photos: Int?
        var splat: Bool?
        var warnings: [String]?
    }
    var id: String
    var address: String
    var title: String
    var description: String
    var price: Double?
    var beds: Double?
    var baths: Double?
    var sqft: Double?
    var status: String
    var visibility: String
    var error: String?
    var share_url: String?
    var viewer_url: String?
    var cover_url: String?
    var summary: Summary?
    var job: Job?
}

struct ListingFields: Codable {
    var address: String?
    var title: String?
    var description: String?
    var price: Double?
    var beds: Double?
    var baths: Double?
    var visibility: String?
}

@MainActor
final class APIClient: ObservableObject {
    static let shared = APIClient()

    @Published private(set) var user: RemoteUser?
    @Published var serverURL: String {
        didSet { UserDefaults.standard.set(serverURL, forKey: "serverURL") }
    }
    @Published private(set) var token: String? {
        didSet { Keychain.set(token, for: "token") }
    }

    var isSignedIn: Bool { token != nil }
    var base: URL? { URL(string: serverURL.trimmingCharacters(in: .whitespaces)) }

    private init() {
        serverURL = UserDefaults.standard.string(forKey: "serverURL") ?? "http://localhost:8000"
        token = Keychain.get("token")
        if let data = UserDefaults.standard.data(forKey: "user") { user = try? JSONDecoder().decode(RemoteUser.self, from: data) }
    }

    // MARK: auth

    struct AuthResponse: Decodable { let token: String; let user: RemoteUser }

    func signIn(email: String, password: String) async throws {
        let r: AuthResponse = try await send("POST", "auth/login", body: ["email": email, "password": password, "device": deviceName])
        setSession(r)
    }

    func signUp(name: String, email: String, password: String) async throws {
        let r: AuthResponse = try await send("POST", "auth/signup",
                                            body: ["name": name, "email": email, "password": password, "device": deviceName])
        setSession(r)
    }

    func signOut() {
        let t = token
        token = nil
        user = nil
        UserDefaults.standard.removeObject(forKey: "user")
        if let t, let base {
            var req = URLRequest(url: base.appendingPathComponent("api/v1/auth/logout"))
            req.httpMethod = "POST"
            req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization")
            URLSession.shared.dataTask(with: req).resume()
        }
    }

    func refreshMe() async {
        guard isSignedIn else { return }
        do {
            let u: RemoteUser = try await send("GET", "me")
            setUser(u)
        } catch let e as APIError where e.status == 401 {
            signOut()
        } catch {}
    }

    private func setSession(_ r: AuthResponse) {
        token = r.token
        setUser(r.user)
    }

    private func setUser(_ u: RemoteUser) {
        user = u
        UserDefaults.standard.set(try? JSONEncoder().encode(u), forKey: "user")
    }

    private var deviceName: String { "Walkthru iOS" }

    // MARK: listings

    func createListing(_ f: ListingFields) async throws -> RemoteListing { try await send("POST", "listings", body: f) }
    func updateListing(_ id: String, _ f: ListingFields) async throws -> RemoteListing { try await send("PATCH", "listings/\(id)", body: f) }
    func listing(_ id: String) async throws -> RemoteListing { try await send("GET", "listings/\(id)") }
    func share(_ id: String) async throws -> String? {
        struct S: Decodable { let url: String? }
        let s: S = try await send("POST", "listings/\(id)/share")
        return s.url
    }

    // MARK: plumbing

    func request(_ method: String, _ path: String) throws -> URLRequest {
        guard let base else { throw APIError(status: 0, message: "The server address in Settings isn't valid") }
        var req = URLRequest(url: base.appendingPathComponent("api/v1/" + path))
        req.httpMethod = method
        req.timeoutInterval = 60
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return req
    }

    func send<T: Decodable>(_ method: String, _ path: String) async throws -> T {
        try await perform(try request(method, path))
    }

    func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B) async throws -> T {
        var req = try request(method, path)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        return try await perform(req)
    }

    private func perform<T: Decodable>(_ req: URLRequest) async throws -> T {
        let (data, resp) = try await URLSession.shared.data(for: req)
        try Self.check(resp, data)
        return try JSONDecoder().decode(T.self, from: data)
    }

    nonisolated static func check(_ resp: URLResponse, _ data: Data) throws {
        guard let h = resp as? HTTPURLResponse else { throw APIError(status: 0, message: "No response from the server") }
        guard (200..<300).contains(h.statusCode) else {
            var msg = "Server error (\(h.statusCode))"
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let d = obj["detail"] as? String { msg = d }
                else if let d = obj["detail"] as? [String: Any], let m = d["message"] as? String { msg = m }
                else if let d = obj["detail"] as? [[String: Any]], let m = d.first?["msg"] as? String { msg = m }
            }
            if h.statusCode == 401 { msg = "Please sign in again" }
            throw APIError(status: h.statusCode, message: msg)
        }
    }
}
