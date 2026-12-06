import { describe, expect, it } from 'vitest';
import { DEFAULT_REMIND_AT, isRemindTime, readVapidKey, REMIND_TIMES, subscribedWith } from '../src/cloud/reminder';

describe('rappel : réglages (SPEC v1.11 §5)', () => {
  it('clé publique VAPID : 65 octets non compressés en base64url', () => {
    const key = 'B' + 'A'.repeat(86);
    expect(readVapidKey(` ${key} `)).toBe(key);
    expect(readVapidKey(undefined)).toBeNull();
    expect(readVapidKey('')).toBeNull();
    expect(readVapidKey('A' + 'A'.repeat(86))).toBeNull();
    expect(readVapidKey(key + '=')).toBeNull();
  });
  it('heures au quart d’heure, de 06:00 à 23:45, défaut 21:00', () => {
    expect(REMIND_TIMES[0]).toBe('06:00');
    expect(REMIND_TIMES.at(-1)).toBe('23:45');
    expect(REMIND_TIMES).toHaveLength(72);
    expect(REMIND_TIMES).toContain(DEFAULT_REMIND_AT);
    expect(REMIND_TIMES.every(isRemindTime)).toBe(true);
    expect(isRemindTime('21:10')).toBe(false);
    expect(isRemindTime('24:00')).toBe(false);
    expect(isRemindTime('9:00')).toBe(false);
  });
  it('abonnement pris avec une autre clé VAPID : à reprendre', () => {
    const raw = new Uint8Array(65).fill(7);
    raw[0] = 4;
    const key = 'BAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc';
    expect(readVapidKey(key)).toBe(key);
    expect(subscribedWith(raw.buffer, key)).toBe(true);
    expect(subscribedWith(raw.buffer, 'B' + 'A'.repeat(86))).toBe(false);
    expect(subscribedWith(null, key)).toBe(true);
    expect(subscribedWith(undefined, key)).toBe(true);
  });
});
