# Audit API și dependențe · 21 decembrie 2026

Am verificat versiunile stabile din registrul npm cu `npm outdated`. Pentru reproducerea mediului folosiți Node 24 și `npm ci`. Fișierul de blocare păstrează versiunile testate.

| Componentă | Versiunea selectată | Verificare înainte de lansare |
|---|---|---|
| [LiveKit Agents](https://www.npmjs.com/package/@livekit/agents) și [modulul OpenAI](https://www.npmjs.com/package/@livekit/agents-plugin-openai) | 1.12.1 | Testați întreruperea agentului și închiderea într-un apel controlat pe Render. |
| [Protocol](https://www.npmjs.com/package/@livekit/protocol) și [SDK server](https://www.npmjs.com/package/livekit-server-sdk) | 1.56.0 și 2.21.0 | Verificați înregistrarea agentului și conectarea SIP dacă folosiți LiveKit. |
| [ws](https://www.npmjs.com/package/ws) | 8.23.4 | Măsurați latența și confirmați închiderea conexiunilor audio. |
| [Playwright](https://www.npmjs.com/package/@playwright/test) | 1.66.1 | Instalați Chromium din versiunea corespunzătoare pentru testele UI. |
| [Wrangler](https://www.npmjs.com/package/wrangler) | 4.176.1 | [Data de compatibilitate](https://developers.cloudflare.com/workers/configuration/compatibility-dates/) corespunde motorului local workerd 1.20261217.1. Testați rutele pe Worker înainte de a activa apelurile. |
| [Twilio Voice](https://www.twilio.com/docs/voice/api/call-resource) și [Verify](https://www.twilio.com/docs/verify/api) | 2010-04-01 și v2 | Data din calea Voice este identificatorul API documentat. Păstrați căile curente. |
| [Upstash Redis](https://upstash.com/docs/redis/features/restapi) și [QStash](https://upstash.com/docs/qstash/api/authentication) | REST și v2 | Verificați pe un mesaj de test semnătura și URL-ul de retur. Evitați apelurile reale în acest test. |
| [Stripe](https://docs.stripe.com/api/versioning) | 2026-12-16.endive | Calea Checkout rămâne /v1. Testați în sandbox înainte de activarea plăților. Versiunea webhook se configurează separat. |

LiveKit Agents 1.12.1 solicită versiunea 0.1.8 a instrumentului de compilare throws-transformer. Am limitat suprascrierea la acest pachet din Agents și am selectat [0.1.9](https://www.npmjs.com/package/@livekit/throws-transformer/v/0.1.9) pentru a actualiza glob și minimatch. Eliminați suprascrierea când Agents include remedierea. Verificarea npm audit nu a semnalat vulnerabilități după actualizare.

Au trecut testele unitare, importul modulului OpenAI, căutarea fișierelor cu glob, verificarea instalării cu npm ci --dry-run și împachetarea cu Wrangler --dry-run. Aceste verificări nu confirmă funcționarea serviciilor externe în producție. Pentru revenire restaurați împreună package.json, package-lock.json și wrangler.json din versiunea anterioară și retestați separat Worker și serviciul de voce.

## Voce și costuri

[GPT-Live-1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) gestionează vocea. [GPT-6.3 Astra](https://developers.openai.com/api/docs/guides/live-delegation) procesează cererile delegate ale agenților noi. Pentru agenții salvați păstrăm selecțiile compatibile. Comparați costul și timpul de răspuns cu Luna pe aceleași scenarii înainte de extindere. Câmpul modelAccess din /health indică doar vizibilitatea în catalog la pornire. Verificați separat un apel autorizat și închiderea prin end_call.

Pentru separarea vocilor păstrăm temporar gpt-4o-transcribe-diarize. Testați transcrierea pe canale separate înainte de retragerea modelului și comparați atribuirea replicilor pe un set de înregistrări aprobate. [Formate de transcriere](https://developers.openai.com/api/reference/python/resources/audio/subresources/transcriptions/methods/create)
