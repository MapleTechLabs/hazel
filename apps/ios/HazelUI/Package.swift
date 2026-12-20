// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "HazelUI",
    platforms: [.iOS(.v26)],
    products: [
        .library(name: "HazelUI", targets: ["HazelUI"]),
    ],
    dependencies: [
        .package(url: "https://github.com/MapleTechLabs/tessera.git", revision: "f6d02b2cdfb582540698f66cc93a88da8bbc6c36"),
    ],
    targets: [
        .target(
            name: "HazelUI",
            dependencies: [
                .product(name: "Tessera", package: "tessera"),
            ],
            // The icons and illustrations (`scripts/export-icons.ts`), plain files read through `Bundle.module`.
            resources: [.copy("Resources/Icons"), .copy("Resources/Illustrations")]
        ),
        .testTarget(
            name: "HazelUITests",
            dependencies: [
                "HazelUI",
                .product(name: "Tessera", package: "tessera"),
            ],
            // The wire goldens are read from packages/ui (one source); see GoldenTests.
            resources: [.copy("JS")]
        ),
    ],
    swiftLanguageModes: [.v6]
)
