/**
 * Essai ponctuel : le connecteur Carrefour accepte-t-il un appel de l'API Claude (clé du serveur), et pas seulement de
 * l'app Claude ? Lancé à la main par .github/workflows/carrefour-probe.yml.
 * Remplit un panier anonyme de 3 articles dans un magasin générique ; ne commande rien.
 * Journal public : ni clé, ni lien ou identifiant de panier.
 */
import Anthropic from '@anthropic-ai/sdk';

const MAX_TURNS = 4;
const client = new Anthropic({ maxRetries: 0, timeout: 240_000 });
const redact = (s) =>
  s
    .replace(/https?:\/\/[^\s"'\\)]+/g, (u) => {
      try {
        return `[lien ${new URL(u).host}]`;
      } catch {
        return '[lien]';
      }
    })
    .replace(/("?cart_?id\\?"?\s*[:=]\s*\\?"?)[\w-]+/gi, '$1[masqué]')
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '[identifiant]');

const messages = [
  {
    role: 'user',
    content:
      'Prépare un panier Carrefour en mode DRIVE. Prends le premier magasin proposé pour « 75011 Paris », sans me poser de question. ' +
      'Ajoute au panier : riz 1 kg, 6 œufs, bananes 1 kg (marque Carrefour si possible). Je ne me connecte pas à un compte. ' +
      'Ne commande rien. Termine par la liste des produits réellement ajoutés et le total. Si un outil échoue, cite son erreur.',
  },
];

const calls = [];
let cartOk = false;
let usage = { input: 0, output: 0 };
try {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-6',
      max_tokens: 16_000,
      betas: ['mcp-client-2026-09-15', 'server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      mcp_servers: [{ type: 'url', url: 'https://claude.mcp.carrefour.fr/v1.2/mcp', name: 'carrefour' }],
      tools: [{ type: 'mcp_toolset', mcp_server_name: 'carrefour' }],
      messages,
    });
    usage = { input: usage.input + res.usage.input_tokens, output: usage.output + res.usage.output_tokens };
    for (const b of res.content) {
      if (b.type === 'mcp_tool_use') {
        calls.push({ id: b.id, name: b.name });
        console.log(`outil ${b.name}`);
      } else if (b.type === 'mcp_tool_result') {
        const name = calls.find((c) => c.id === b.tool_use_id)?.name ?? '?';
        console.log(`  ${name} : ${b.is_error ? 'ERREUR' : 'ok'} ${b.is_error ? redact(JSON.stringify(b.content)).slice(0, 600) : ''}`);
        if (name === 'add_to_cart' && !b.is_error) cartOk = true;
      } else if (b.type === 'text') {
        console.log(redact(b.text));
      }
    }
    console.log(`fin de tour : ${res.stop_reason}`);
    if (res.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: res.content });
  }
} catch (e) {
  if (!(e instanceof Anthropic.APIError)) throw e;
  console.log(`erreur API ${e.status ?? 'réseau'} : ${redact(e.message).slice(0, 800)}`);
}
console.log(`jetons : ${usage.input} en entrée, ${usage.output} en sortie`);
console.log(cartOk ? 'RÉSULTAT : panier rempli par l’API' : 'RÉSULTAT : panier non rempli');
process.exitCode = cartOk ? 0 : 1;
