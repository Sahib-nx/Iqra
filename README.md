# Iqra

Islamic Reading & Learning Companion — **Phase 0 Foundation Shell**.

This repository currently contains only the Expo SDK 58 + TypeScript + Expo Router architectural shell, token-driven design system, RTL helpers, responsive phone/tablet navigation, minimal privacy-safe performance marks, CI checks, and [ADR-0001](docs/adr/0001-phase0-architecture.md).

Reading, SQLite tables, Supabase Auth/RLS, BYOK AI providers, voice, rooms, Knowledge Vault, OTA publishing, and APK self-installation are **not implemented yet**.

## Development Workflow

1. Build and install **one** local Android Expo Development Build (requires JDK 17, Android SDK, and a device/emulator):
   ```powershell
   npm run android
   ```
2. For subsequent JS/TS/UI development, use the dev server with Fast Refresh (no native rebuild required):
   ```powershell
   npx expo start --dev-client
   ```
3. Rebuild the Development Build **only** when native dependencies, config plugins, permissions, or SDK/runtime versions change.

## Verification Commands

```powershell
npm run typecheck
npm run lint
npm test
npm run config:check
npm run doctor
npm run fingerprint:check
```

## Rules & Security

- Copy `.env.example` to `.env` locally; never commit `.env`, keystores, or real secrets.
- Never place service-role keys, BYOK provider keys, signing credentials, or Cloudinary secrets in client code or logs.
- See `AGENTS.md` and `Iqra_Product_and_Engineering_Specification_v1.docx` for full rules.
