# Sécurité

## Signaler une vulnérabilité

Merci de la signaler en privé, sans ouvrir de ticket public :
onglet **Security** du dépôt, puis **Report a vulnerability** (signalement privé de GitHub).
Décris ce que tu as trouvé, comment le reproduire et l'effet possible.

## Périmètre

- l'app (ce dépôt) et son déploiement ;
- la configuration Supabase décrite dans `supabase/` : règles d'accès (RLS), fonctions SQL, Edge Function `off-product` ;
- les en-têtes HTTP et la Content Security Policy.

Hors périmètre : les failles de Supabase, Cloudflare, GitHub ou Open Food Facts eux-mêmes (à signaler à ces services),
l'ingénierie sociale, les attaques physiques, les résultats de scanners automatiques sans exploitation démontrée.

## À ne pas faire

- Ne teste jamais sur les données d'autres personnes : crée tes propres comptes de test.
- Pas de déni de service, pas de test de charge, pas de spam d'envoi d'e-mails.
- N'accède pas à plus de données que nécessaire pour démontrer le problème, et ne les conserve pas.
- Ne publie rien avant que le correctif soit en ligne.

## Délais

RepEAT est un projet personnel : réponse au mieux, en général sous quelques jours, sans engagement de délai
ni de récompense. Un correctif est publié dès qu'il est prêt, avec mention du signalement si tu le souhaites.
