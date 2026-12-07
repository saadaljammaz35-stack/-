import Foundation

struct Channel: Identifiable, Codable, Hashable {
    var id = UUID()
    var name: String
    var url: String
    var group: String = "عام"
    var logo: String? = nil
}

@MainActor
final class ChannelStore: ObservableObject {
    @Published var channels: [Channel] = [] { didSet { save() } }
    @Published var playlistURL: String = UserDefaults.standard.string(forKey: "playlistURL") ?? ""

    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("channels.json")
    }()

    init() {
        if let data = try? Data(contentsOf: fileURL),
           let list = try? JSONDecoder().decode([Channel].self, from: data) {
            channels = list
        }
    }

    var groups: [String] {
        var seen = Set<String>()
        return channels.map(\.group).filter { seen.insert($0).inserted }
    }

    func add(_ c: Channel) { channels.append(c) }

    func delete(_ c: Channel) { channels.removeAll { $0.id == c.id } }

    func update(_ c: Channel) {
        if let i = channels.firstIndex(where: { $0.id == c.id }) { channels[i] = c }
    }

    /// Downloads an M3U playlist and replaces the channels that came from it.
    func importPlaylist(from urlString: String) async throws -> Int {
        guard let url = URL(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw URLError(.badURL)
        }
        let (data, _) = try await URLSession.shared.data(from: url)
        let text = String(decoding: data, as: UTF8.self)
        let parsed = M3UParser.parse(text)
        if parsed.isEmpty { throw URLError(.cannotParseResponse) }
        channels.append(contentsOf: parsed)
        playlistURL = urlString
        UserDefaults.standard.set(urlString, forKey: "playlistURL")
        return parsed.count
    }

    func importText(_ text: String) -> Int {
        let parsed = M3UParser.parse(text)
        channels.append(contentsOf: parsed)
        return parsed.count
    }

    private func save() {
        if let data = try? JSONEncoder().encode(channels) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }
}

enum M3UParser {
    static func parse(_ text: String) -> [Channel] {
        var result: [Channel] = []
        var pendingName: String?
        var pendingGroup = "عام"
        var pendingLogo: String?

        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            if line.hasPrefix("#EXTINF") {
                pendingName = line.components(separatedBy: ",").dropFirst().joined(separator: ",")
                    .trimmingCharacters(in: .whitespaces)
                pendingGroup = attribute("group-title", in: line) ?? "عام"
                pendingLogo = attribute("tvg-logo", in: line)
            } else if line.hasPrefix("#") {
                continue
            } else if line.contains("://") {
                let name = (pendingName?.isEmpty == false ? pendingName! : "قناة \(result.count + 1)")
                result.append(Channel(name: name, url: line,
                                      group: pendingGroup.isEmpty ? "عام" : pendingGroup,
                                      logo: pendingLogo))
                pendingName = nil; pendingGroup = "عام"; pendingLogo = nil
            }
        }
        return result
    }

    private static func attribute(_ key: String, in line: String) -> String? {
        guard let r = line.range(of: key + "=\"") else { return nil }
        let rest = line[r.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return nil }
        return String(rest[..<end])
    }
}
