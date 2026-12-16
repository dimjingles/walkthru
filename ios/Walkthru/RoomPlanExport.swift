import Foundation
import RoomPlan
import simd

/// Writes RoomPlan results as a small, stable JSON ("walkthru structure v1") that the server
/// turns into the editable house model. Metres, ARKit world frame (y up). Each element gives its
/// centre, the direction of its local x axis (along a wall), and its size, so the server never has
/// to depend on how Apple encodes CapturedRoom internally.
enum RoomPlanExport {
    static func json(rooms: [CapturedRoom], structure: CapturedStructure?) throws -> Data {
        var out: [String: Any] = ["format": "walkthru-structure", "version": 1, "units": "m", "up": "y"]
        if let s = structure {
            out["walls"] = s.walls.map(surface)
            out["doors"] = s.doors.map(surface)
            out["windows"] = s.windows.map(surface)
            out["openings"] = s.openings.map(surface)
            out["floors"] = s.floors.map(surface)
            out["objects"] = s.objects.map(object)
            out["sections"] = s.sections.map(section)
        } else {
            out["walls"] = rooms.flatMap { $0.walls.map(surface) }
            out["doors"] = rooms.flatMap { $0.doors.map(surface) }
            out["windows"] = rooms.flatMap { $0.windows.map(surface) }
            out["openings"] = rooms.flatMap { $0.openings.map(surface) }
            out["floors"] = rooms.flatMap { $0.floors.map(surface) }
            out["objects"] = rooms.flatMap { $0.objects.map(object) }
            out["sections"] = rooms.flatMap { $0.sections.map(section) }
        }
        return try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys])
    }

    private static func frame(_ t: simd_float4x4) -> [String: Any] {
        let c = t.columns.3, x = t.columns.0
        return ["center": [c.x, c.y, c.z], "xAxis": [x.x, x.y, x.z], "transform": flatten(t)]
    }

    private static func surface(_ s: CapturedRoom.Surface) -> [String: Any] {
        var d = frame(s.transform)
        d["id"] = s.identifier.uuidString
        if let p = s.parentIdentifier { d["parent"] = p.uuidString }
        d["width"] = s.dimensions.x
        d["height"] = s.dimensions.y
        d["story"] = s.story
        d["confidence"] = "\(s.confidence)"
        switch s.category {
        case .door(let isOpen): d["category"] = "door"; d["isOpen"] = isOpen
        case .window: d["category"] = "window"
        case .opening: d["category"] = "opening"
        case .wall: d["category"] = "wall"
        case .floor: d["category"] = "floor"
        @unknown default: d["category"] = "other"
        }
        if !s.polygonCorners.isEmpty { d["polygon"] = s.polygonCorners.map { [$0.x, $0.y, $0.z] } }
        return d
    }

    private static func object(_ o: CapturedRoom.Object) -> [String: Any] {
        var d = frame(o.transform)
        d["id"] = o.identifier.uuidString
        d["category"] = "\(o.category)"          // e.g. "sofa", "bed", "refrigerator"
        d["size"] = [o.dimensions.x, o.dimensions.y, o.dimensions.z]   // width, height, depth
        d["story"] = o.story
        return d
    }

    private static func section(_ s: CapturedRoom.Section) -> [String: Any] {
        ["label": "\(s.label)", "center": [s.center.x, s.center.y, s.center.z], "story": s.story]
    }
}

/// Stitches all scanned rooms into a single house and writes it to the listing folder.
enum HouseExport {
    /// Rooms saved on disk (capturedroom.json), in scan order, skipping demo rooms.
    static func savedRooms(in folder: URL, rooms: [RoomRecord]) -> [CapturedRoom] {
        rooms.compactMap { r in
            guard !r.isDemo, let data = try? Data(contentsOf: folder.appendingPathComponent(r.folder).appendingPathComponent("capturedroom.json")) else { return nil }
            return try? JSONDecoder().decode(CapturedRoom.self, from: data)
        }
    }

    static func build(rooms: [CapturedRoom], to folder: URL) async throws -> CapturedStructure {
        let builder = StructureBuilder(options: [.beautifyObjects])
        let structure = try await builder.capturedStructure(from: rooms)
        let usdz = folder.appendingPathComponent("house.usdz")
        try? FileManager.default.removeItem(at: usdz)
        try structure.export(to: usdz)
        try RoomPlanExport.json(rooms: rooms, structure: structure)
            .write(to: folder.appendingPathComponent("structure.json"), options: .atomic)
        return structure
    }
}
