// swift-tools-version: 6.2
import PackageDescription

// The API's shapes as Swift sees them: generated from `@hazel/domain` (`scripts/swift-contracts.ts`).
// Foundation only, so its tests run on the Mac (`swift test --package-path apps/ios/Contracts`).
let package = Package(
    name: "HazelContracts",
    platforms: [.iOS(.v26), .macOS(.v15)],
    products: [
        .library(name: "HazelContracts", targets: ["HazelContracts"]),
    ],
    targets: [
        .target(name: "HazelContracts"),
        .testTarget(
            name: "HazelContractsTests",
            dependencies: ["HazelContracts"],
            // Generated with the types: what the schemas encode, decoded and encoded back here.
            resources: [.copy("Goldens")]
        ),
    ],
    swiftLanguageModes: [.v6]
)
