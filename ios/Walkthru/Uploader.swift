import Foundation

/// Sends a listing folder to the Walkthru server.
///   POST /api/listings                     {address}            -> {id}
///   PUT  /api/listings/{id}/files/{path}   raw file bytes
///   POST /api/listings/{id}/submit                              -> starts processing
/// Prototype: plain uploads, one file at a time. Product: presigned URLs to R2 and a background
/// URLSession so uploads continue when the app is closed.
struct Uploader {
    var server: URL

    struct Progress { var sent: Int; var total: Int }

    func upload(listing: Listing, folder: URL, progress: @escaping (Progress) -> Void) async throws -> String {
        let id = try await createListing(listing)
        let files = allFiles(in: folder)
        for (i, file) in files.enumerated() {
            let rel = String(file.path.dropFirst(folder.path.count + 1))
            var req = URLRequest(url: server.appendingPathComponent("api/listings/\(id)/files/\(rel)"))
            req.httpMethod = "PUT"
            req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            let (_, resp) = try await URLSession.shared.upload(for: req, fromFile: file)
            try check(resp)
            progress(Progress(sent: i + 1, total: files.count))
        }
        var submit = URLRequest(url: server.appendingPathComponent("api/listings/\(id)/submit"))
        submit.httpMethod = "POST"
        let (_, resp) = try await URLSession.shared.data(for: submit)
        try check(resp)
        return id
    }

    private func createListing(_ listing: Listing) async throws -> String {
        if let id = listing.remoteId { return id }
        var req = URLRequest(url: server.appendingPathComponent("api/listings"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["address": listing.address, "rooms": listing.rooms.map(\.name)])
        let (data, resp) = try await URLSession.shared.data(for: req)
        try check(resp)
        guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any], let id = obj["id"] as? String else {
            throw URLError(.cannotParseResponse)
        }
        return id
    }

    private func allFiles(in folder: URL) -> [URL] {
        let e = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey])
        var out: [URL] = []
        while let u = e?.nextObject() as? URL {
            if (try? u.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true { out.append(u) }
        }
        // Small files first so the server sees the structure before thousands of frames.
        return out.sorted { a, b in
            let sa = (try? a.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            let sb = (try? b.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return sa < sb
        }
    }

    private func check(_ resp: URLResponse) throws {
        guard let h = resp as? HTTPURLResponse, (200..<300).contains(h.statusCode) else { throw URLError(.badServerResponse) }
    }
}
