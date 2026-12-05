import Foundation

public struct MediaItemDTO: Codable, Identifiable, Sendable {
    public let id: String
    public let filename: String
    public let media_kind: String
    public let content_type: String
    public let size_bytes: Int64
    public let is_public: Bool
    public let thumbnail_url: String?
    public let stream_url: String
    public let download_url: String
}

public struct MediaListDTO: Codable, Sendable {
    public let items: [MediaItemDTO]
    public let total: Int
}

public struct LoginResponseDTO: Codable, Sendable {
    public let access_token: String
}

@MainActor
public final class FommApiClient: ObservableObject {
    @Published public var serverUrl: String {
        didSet { UserDefaults.standard.set(serverUrl, forKey: "fomm_server_url") }
    }
    @Published public var accessToken: String? {
        didSet { UserDefaults.standard.set(accessToken, forKey: "fomm_access_token") }
    }
    @Published public var items: [MediaItemDTO] = []
    @Published public var errorMessage: String?

    public init() {
        self.serverUrl = UserDefaults.standard.string(forKey: "fomm_server_url") ?? "http://localhost:8000"
        self.accessToken = UserDefaults.standard.string(forKey: "fomm_access_token")
    }

    private var baseURL: String { serverUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")) }

    public func login(email: String, password: String) async {
        errorMessage = nil
        guard let url = URL(string: "\(baseURL)/api/v1/auth/login") else {
            errorMessage = "Invalid server URL."
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["email": email, "password": password])

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                errorMessage = "Sign-in failed. Check server URL and credentials."
                return
            }
            let decoded = try JSONDecoder().decode(LoginResponseDTO.self, from: data)
            self.accessToken = decoded.access_token
            await loadMedia(search: "")
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func logout() async {
        if let token = accessToken, let url = URL(string: "\(baseURL)/api/v1/auth/logout") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            _ = try? await URLSession.shared.data(for: req)
        }
        accessToken = nil
        items = []
    }

    public func loadMedia(search: String) async {
        guard let token = accessToken else { return }
        let encoded = search.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        let qs = search.isEmpty ? "" : "?search=\(encoded)"
        guard let url = URL(string: "\(baseURL)/api/v1/media\(qs)") else { return }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                errorMessage = "Failed to load media library."
                return
            }
            let decoded = try JSONDecoder().decode(MediaListDTO.self, from: data)
            self.items = decoded.items
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func uploadFile(filename: String, mimeType: String, fileData: Data) async {
        guard let token = accessToken, let url = URL(string: "\(baseURL)/api/v1/media/upload") else { return }
        let boundary = "Boundary-\(UUID().uuidString)"
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\n".data(using: .utf8)!)
        body.append("Content-Type: \(mimeType)\r\n\r\n".data(using: .utf8)!)
        body.append(fileData)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        req.httpBody = body

        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                errorMessage = "Upload rejected by server."
                return
            }
            await loadMedia(search: "")
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func authenticatedURL(path: String) -> URL? {
        guard let token = accessToken else { return nil }
        return URL(string: "\(baseURL)\(path)?access_token=\(token)")
    }
}
