import fs from 'node:fs';
import path from 'node:path';
import type { SpoofProfile } from './types.js';

export function loadSpoofProfiles(rootDir: string): SpoofProfile[] {
  const dir = path.join(rootDir, 'profiles');
  if (!fs.existsSync(dir)) return [];

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.env'))
    .sort();

  const profiles: SpoofProfile[] = [];
  for (const file of files) {
    const id = file.replace(/\.env$/, '');
    const content = fs.readFileSync(path.join(dir, file), 'utf-8');
    const kv: Record<string, string> = {};
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      kv[k] = v;
    }

    profiles.push({
      id,
      name: kv.SPOOF_PROFILE_NAME || id,
      brand: kv.SPOOF_BRAND || 'google',
      manufacturer: kv.SPOOF_MANUFACTURER || 'Google',
      model: kv.SPOOF_MODEL || id,
      device: kv.SPOOF_DEVICE || id,
      productName: kv.SPOOF_NAME || id,
      board: kv.SPOOF_BOARD || id,
      fingerprint: kv.SPOOF_FINGERPRINT || '',
      displayId: kv.SPOOF_DISPLAY_ID || '',
      incremental: kv.SPOOF_INCREMENTAL || '',
      securityPatch: kv.SPOOF_SECURITY_PATCH || '2024-03-05',
      serialPrefix: kv.SPOOF_SERIAL_PREFIX || 'ZNP00001',
    });
  }
  return profiles;
}

export function saveSpoofProfile(rootDir: string, profile: SpoofProfile): SpoofProfile {
  const safeId = profile.id.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid profile ID');
  const dir = path.join(rootDir, 'profiles');
  fs.mkdirSync(dir, { recursive: true });
  const lines = [
    `# Device Spoofing Profile: ${profile.name}`,
    `SPOOF_PROFILE_NAME="${profile.name}"`,
    `SPOOF_BRAND="${profile.brand}"`,
    `SPOOF_MANUFACTURER="${profile.manufacturer}"`,
    `SPOOF_MODEL="${profile.model}"`,
    `SPOOF_DEVICE="${profile.device}"`,
    `SPOOF_NAME="${profile.productName}"`,
    `SPOOF_BOARD="${profile.board}"`,
    `SPOOF_FINGERPRINT="${profile.fingerprint}"`,
    `SPOOF_DISPLAY_ID="${profile.displayId}"`,
    `SPOOF_INCREMENTAL="${profile.incremental}"`,
    `SPOOF_SECURITY_PATCH="${profile.securityPatch}"`,
    `SPOOF_SERIAL_PREFIX="${profile.serialPrefix}"`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, `${safeId}.env`), lines, 'utf-8');
  return { ...profile, id: safeId };
}

