#if canImport(SwiftUI)
import SwiftUI
import UniformTypeIdentifiers

@main
public struct FOMMDClientApp: App {
    @StateObject private var api = FommApiClient()

    public init() {}

    public var body: some Scene {
        WindowGroup {
            RootContentView()
                .environmentObject(api)
        }
    }
}

struct RootContentView: View {
    @EnvironmentObject var api: FommApiClient
    @State private var showSettings = false

    var body: some View {
        NavigationStack {
            Group {
                if api.accessToken == nil {
                    LoginView()
                } else {
                    MediaLibraryView()
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Server") { showSettings = true }
                }
            }
            .sheet(isPresented: $showSettings) {
                ServerSettingsView()
            }
        }
    }
}

struct ServerSettingsView: View {
    @EnvironmentObject var api: FommApiClient
    @Environment(\.dismiss) var dismiss
    @State private var urlDraft = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Self-Hosted Server Address") {
                    TextField("https://media.local", text: $urlDraft)
                        .keyboardType(.URL)
                        .autocapitalization(.none)
                        .disableAutocorrection(true)
                }
            }
            .navigationTitle("Server Settings")
            .onAppear { urlDraft = api.serverUrl }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let newUrl = urlDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                        if newUrl != api.serverUrl {
                            api.accessToken = nil
                            api.items = []
                        }
                        api.serverUrl = newUrl
                        dismiss()
                    }
                }
            }
        }
    }
}

struct LoginView: View {
    @EnvironmentObject var api: FommApiClient
    @State private var email = ""
    @State private var password = ""

    var body: some View {
        Form {
            Section("Server: \(api.serverUrl)") {
                TextField("Email", text: $email)
                    .keyboardType(.emailAddress)
                    .autocapitalization(.none)
                SecureField("Password", text: $password)
            }
            if let err = api.errorMessage {
                Text(err).foregroundStyle(.red).font(.footnote)
            }
            Button("Sign In") {
                Task { await api.login(email: email, password: password) }
            }
        }
        .navigationTitle("FOMM-D Media")
    }
}

struct MediaLibraryView: View {
    @EnvironmentObject var api: FommApiClient
    @State private var search = ""
    @State private var showImporter = false

    var body: some View {
        List(api.items) { item in
            NavigationLink(destination: MediaDetailView(item: item)) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.filename).font(.headline)
                    Text("\(item.media_kind.capitalized) • \(ByteCountFormatter.string(fromByteCount: item.size_bytes, countStyle: .file))")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .searchable(text: $search)
        .onChange(of: search) { _, val in
            Task { await api.loadMedia(search: val) }
        }
        .navigationTitle("Media Library")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button("Sign Out") { Task { await api.logout() } }
            }
            ToolbarItem(placement: .bottomBar) {
                Button("Upload File") { showImporter = true }
            }
        }
        .fileImporter(isPresented: $showImporter, allowedContentTypes: [.data]) { result in
            if case .success(let url) = result, url.startAccessingSecurityScopedResource() {
                defer { url.stopAccessingSecurityScopedResource() }
                if let data = try? Data(contentsOf: url) {
                    Task { await api.uploadFile(filename: url.lastPathComponent, mimeType: "application/octet-stream", fileData: data) }
                }
            }
        }
        .task { await api.loadMedia(search: "") }
    }
}

struct MediaDetailView: View {
    @EnvironmentObject var api: FommApiClient
    let item: MediaItemDTO

    var body: some View {
        VStack(spacing: 16) {
            if item.media_kind == "image", let url = api.authenticatedURL(path: item.stream_url) {
                AsyncImage(url: url) { img in
                    img.resizable().scaledToFit()
                } placeholder: {
                    ProgressView()
                }
                .frame(maxHeight: 320)
            }
            List {
                LabeledContent("File", value: item.filename)
                LabeledContent("Type", value: item.content_type)
                LabeledContent("Size", value: ByteCountFormatter.string(fromByteCount: item.size_bytes, countStyle: .file))
                LabeledContent("Access", value: item.is_public ? "Public" : "Private")
            }
        }
        .navigationTitle(item.filename)
    }
}
#endif
