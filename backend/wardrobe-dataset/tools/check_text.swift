// Finds text, logos or watermarks the image model drew despite the prompt (macOS only: Apple's Vision OCR).
// Prints "<file>\t<text>" for every image (paths on stdin) where it finds text; buttons sometimes read as "•" or "O".
//
//   swiftc -O tools/check_text.swift -o /tmp/check_text
//   ls wardrobe/*/*/*.webp | /tmp/check_text
//
// Anything real: regenerate it with  python tools/generate.py --ids <ID> --force
import Foundation
import Vision
import AppKit

while let line = readLine() {
    let path = line.trimmingCharacters(in: .whitespaces)
    guard let image = NSImage(contentsOfFile: path),
          let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    try? VNImageRequestHandler(cgImage: cg).perform([request])
    let words = (request.results ?? []).compactMap { $0.topCandidates(1).first }.filter { $0.confidence > 0.3 }.map { $0.string }
    if !words.isEmpty { print("\(path)\t\(words.joined(separator: " | "))") }
}
