/**
 * Essai ponctuel : texte exact que l'API Claude reçoit du connecteur Carrefour, pour la livraison et l'ajout au panier
 * (la fonction carrefour-cart le lit). Adresse publique, panier anonyme d'un article, aucune commande.
 * Journal public : lien et identifiant de panier masqués.
 */
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ maxRetries: 0, timeout: 110_000 });
const redact = (s) => s.replace(/MCP_[\w-]+/g, 'MCP_MASQUÉ').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '[identifiant]');
const LAD = { name: 'set_pickup_mode', input: { pickup_mode: 'LAD' } };
const STORE = { id: '1110', name: 'Paris Intra Muros Vitry', city: 'Vitry-sur-Seine', facility_service_id: '1110-151-900504' };
const CASES = {
  livraison: [LAD, { name: 'auto_select_delivery_location', input: { query: "Place de l'Hôtel de Ville, 75004 Paris" } }],
  panier: [
    LAD,
    { name: 'set_store', input: { store: STORE } },
    { name: 'add_to_cart', input: { facility_service_id: STORE.facility_service_id, service_type: 'LAD', products: [{ gtin: '3017620422003', quantity: 1 }, { gtin: '3560071462260', quantity: 1 }] } },
  ],
};

async function probe(label, calls) {
  const out = [`===== ${label}`];
  try {
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-6',
      max_tokens: 16_000,
      betas: ['mcp-client-2025-11-20', 'server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      mcp_servers: [{ type: 'url', url: 'https://claude.mcp.carrefour.fr/v1.2/mcp', name: 'carrefour' }],
      tools: [{ type: 'mcp_toolset', mcp_server_name: 'carrefour', default_config: { enabled: false }, configs: Object.fromEntries(calls.map((c) => [c.name, { enabled: true }])) }],
      system: 'Fais chaque appel une seule fois, dans l’ordre, avec exactement les arguments donnés. Termine par « ok ».',
      messages: [{ role: 'user', content: JSON.stringify(calls) }],
    });
    for (const b of res.content) {
      if (b.type === 'mcp_tool_use') out.push(`appel ${b.name}`);
      else if (b.type === 'mcp_tool_result') out.push(`résultat erreur=${b.is_error} ${redact(JSON.stringify(b.content)).slice(0, 6000)}`);
      else if (b.type === 'text') out.push(`modèle : ${redact(b.text)}`);
    }
    out.push(`fin ${res.stop_reason}, jetons ${res.usage.input_tokens} + ${res.usage.output_tokens}`);
  } catch (e) {
    if (!(e instanceof Anthropic.APIError)) throw e;
    out.push(`erreur API ${e.status ?? 'réseau'} : ${redact(e.message).slice(0, 800)}`);
  }
  return out.join('\n');
}

console.log((await Promise.all(Object.entries(CASES).map(([k, v]) => probe(k, v)))).join('\n'));
