/**
 * Configuration du compte en ligne (SPEC v1.5 §3.1), fixée à la construction.
 * Absente : les fonctions en ligne sont masquées, l'app fonctionne comme en v1.4.
 */
import { readCloudConfig, type CloudConfig } from './configParse';

export { readCloudConfig, type CloudConfig };

export const cloudConfig: CloudConfig | null = readCloudConfig(import.meta.env as Record<string, string | undefined>);

export const cloudEnabled = cloudConfig !== null;
