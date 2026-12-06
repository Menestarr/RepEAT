/** Affiche une paire de clés VAPID neuve (SPEC-v1.11.md §8). Usage : npm run vapid. La clé privée ne s'écrit nulle part. */
import { generateVapidKeys } from '../supabase/functions/send-reminders/webpush';

const { publicKey, privateKey } = await generateVapidKeys();
console.log(`Variable de dépôt VITE_VAPID_PUBLIC_KEY (publique) :\n${publicKey}\n`);
console.log(`Secret de dépôt VAPID_PRIVATE_KEY (à garder secrète) :\n${privateKey}`);
