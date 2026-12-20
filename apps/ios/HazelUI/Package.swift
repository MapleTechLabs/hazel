// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "HazelUI",
    platforms: [.iOS(.v26)],
    products: [
        .library(name: "HazelUI", targets: ["HazelUI"]),
    ],
    dependencies: [
        .package(url: "https://github.com/MapleTechLabs/tessera.git", revision: "015be2c904eb56b344f7f501a79853a99d576541"),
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
