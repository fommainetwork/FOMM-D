// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "FOMMDClient",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "FOMMDClient", targets: ["FOMMDClient"]),
    ],
    targets: [
        .target(name: "FOMMDClient", path: "Sources/FOMMDClient"),
    ]
)
