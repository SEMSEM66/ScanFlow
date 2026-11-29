# Needs User

Things only the owner can do. Agents never wait for these. Newest entries at the bottom; mark `[x]` when done.

## #1 - Get a test IPA of `swarm/integration`
Pushing a non-main branch triggers **no** automatic build. A manual run on `swarm/integration` builds only the IPA artifact (no release is published, `main` stays untouched) and costs 1 macOS build.

1. In PowerShell, in your ScanFlow checkout (agents never push):
   ```powershell
   git push origin swarm/integration
   ```
2. GitHub -> Actions -> "Build iOS IPA & Publish Release" -> "Run workflow" -> choose branch `swarm/integration` -> "Run workflow".
3. When it finishes, download the artifact `ScanFlow-v2.1.0-ipa` and sideload it.
4. Then follow `docs/DEVICE_TEST_QUEUE.md`.

## #2 - Switch CI from `npm install` to `npm ci`
Agents may not edit `.github/workflows/*` (G8). Now that `package-lock.json` is regenerated in Round 0 (D1), step 5 of `.github/workflows/build-ipa.yml` (lines 80-83) should be reproducible. Change line 82 inside the `run: |` block:
```diff
-          npm install
+          npm ci
```
(Keep `node scripts/patch-expo-modules-jsi.js` on line 83 untouched.) Commit and push it yourself.

## #3 - Optional CI Compile Spike for Explicit PDFKit AES Encryption (`swarm/native-pdf-aes`)
Under Guardrail G7, Swift native code cannot be compiled locally on Windows and cannot be merged into `swarm/integration` without CI verification.
If you wish to configure Apple PDFKit with explicit 128-bit / 256-bit AES key lengths (`CGPDFContextEncryptionKeyLength` in `ScanFlowOcrModule.swift:348-351`):
1. In PowerShell, create and push an isolated native feature branch:
   ```powershell
   git checkout -b swarm/native-pdf-aes swarm/integration
   # make Swift edit in modules/scanflow-ocr/ios/ScanFlowOcrModule.swift
   git commit -am "feat(native): specify explicit AES key length in PDFKit write options"
   git push origin swarm/native-pdf-aes
   ```
2. In GitHub Actions, run a manual workflow on branch `swarm/native-pdf-aes` to verify that macOS Xcode compiles the CoreGraphics context dictionary cleanly.
3. Sideload the artifact and verify password entry in the iOS Files app on your physical iPhone.