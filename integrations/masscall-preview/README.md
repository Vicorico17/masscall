# Masscall Preview

Simulare exclusiv locală. Folosește Node 24.22.3 sau o versiune compatibilă cu import.meta.main. Nu sunt necesare pachete, conturi sau configurări de mediu.

Din directorul integrations/masscall-preview rulează `node --test --test-isolation=none preview.test.mjs`. Testele citesc modulele existente din rădăcina depozitului (../..). Serverul este independent. Pentru o probă manuală rulează `node plugin/server.mjs` și introdu câte un mesaj pe linie.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"masscall_preview","arguments":{"recipientCount":6}}}
```

Șase contacte necesită o alocare de 600 de cenți USD, peste bugetul implicit de 500. Limita implicită este de cinci contacte. price rămâne null. Nu se rezervă bani.

## Clienți, numai după autorizare separată

- [Codex](https://developers.openai.com/plugins/build/plugins) folosește plugin/ ca rădăcină portabilă cu plugin.json și mcp.json. Într-un depozit de test separat copiază plugin/ la plugins/masscall-preview și folosește următorul catalog local în .agents/plugins/marketplace.json, fără a înlocui un catalog existent. Selectează masscall-preview în interfața Plugins și verifică singurul instrument disponibil. Modificările sursei necesită actualizarea copiei din cache.
- [Claude Code](https://code.claude.com/docs/en/plugins/overview) poate valida pachetul cu `claude plugin validate ./plugin` și îl poate încărca pentru o sesiune cu `claude --plugin-dir ./plugin`. Verifică /mcp. Nu este o extensie Claude Desktop.
- În ambele cazuri node trebuie să fie în PATH. Cere „Simulează bugetul Masscall pentru șase contacte fictive”. Dacă lipsește instrumentul, verifică versiunea clientului și rezolvarea căii server.mjs. Testele substituie variabilele de cale local. Încărcarea în clienți nu a fost verificată.

```json
{"name":"masscall-local","plugins":[{"name":"masscall-preview","source":{"source":"local","path":"./plugins/masscall-preview"},"policy":{"installation":"AVAILABLE","authentication":"ON_INSTALL"},"category":"Productivity"}]}
```

## Limite

Modelul reproduce din ../../lib/campaigns.js doar campaignPolicy și verificarea bugetului din normalizeCampaign. Folosește 1–20 contacte, budgetCents 100–2000, reserveCents 100–buget și bridgeRetries 0–3 (implicit 2). Reîncercările nu multiplică alocarea inițială. Repetă testele după modificări ale politicii. Nu trimite date personale.

LiberGENT separă cotele MCP de creditele web (docs/agent-integrations.md și README.md §574 în proiectul vecin). Masscall are abonamente Studio în lib/studio.js. Nu există aici un tarif verificat pentru agenți, măsurare facturabilă, sold, decontare sau plată.

POST /api/campaigns?action=create poate programa apeluri reale. Nu există acces la acest endpoint, SMS, rețea, jurnal sau lista de excludere. Rezultatul este o simulare, fără validarea unei campanii complete. Nu acceptă aprobări. Înainte de orice integrare reală, impune pe server verificarea proprietarului și a numărului, acordurile salvate pentru apel și înregistrare, excluderea inclusiv la refuz, intervalul orar, prezentarea AI și aprobarea explicită a utilizatorului pentru fiecare apel concret. Revalidează la execuție, blochează la incertitudine și păstrează jurnalul operatorului fără date sensibile. O estimare nu conferă permisiune.

## Verificarea locală și contorizarea

Codex CLI 0.177.1 a descoperit exclusiv masscall_preview prin app-server --stdio și mcpServerStatus/list, cu director temporar gol și opțiuni -c pentru mcp_servers.masscall.command și mcp_servers.masscall.args. Am rezolvat manual calea din mcp.json. Această probă validează MCP direct. Nici 0.177.1, nici 0.179.0-alpha.5.1 nu oferă încărcarea pluginului din director pentru o singură sesiune în comenzile plugin verificate. Claude Code nu a fost găsit în PATH sau în locațiile locale verificate.

agentUsage.previewRequests numără în memorie fiecare simulare validă, inclusiv depășirile de buget și cererile repetate. Descoperirea și argumentele invalide nu se contorizează. Unitatea este cererea, indiferent de numărul de contacte. Contorul se resetează la repornirea procesului. Nu trimite date și nu modifică bugetul, abonamentul sau limitele Studio.

LiberGENT (src/integration.js, liniile 172–219 și src/agent-mcp.js, linia 30) separă contorizarea transportului MCP de cota comună de căutare. Masscall (../../lib/studio.js) contorizează apelurile prin Redis. Pentru limite reale între sesiuni lipsesc identitatea verificată a integrării, contorul persistent partajat pentru agenți și politica de cotă. Nu există o regulă de conversie în costuri. Nu folosi contorul local pentru facturare sau controlul accesului.

## Claude Desktop — exemplu inactiv, separat de Claude Code

[Exemplul Windows](./claude-desktop.example.json) urmează [ghidul MCP pentru Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers). Este doar un exemplu pentru transportul local stdio. Nu a fost activat sau testat în aplicație. Cheia mcpServers aparține fișierului claude_desktop_config.json. Păstrează configurațiile existente. Dacă vei autoriza configurarea, adaptează calea absolută către server.mjs și folosește calea absolută către node.exe dacă aplicația nu găsește node în PATH. Nu sunt necesare chei sau variabile de mediu.

## Rezultatele invocărilor prin Codex

Două procese Codex CLI 0.177.1 independente, fiecare cu director temporar gol, configurare MCP prin argumente și thread/start efemer, doar în citire. După mcpServerStatus/list, fiecare proces a invocat masscall_preview prin mcpServer/tool/call cu threadId, server masscall și numai recipientCount în arguments. Fără turn de model. Ambele procese au dat aceeași secvență.

| Contacte | Alocare estimată în cenți USD | Rezultat | previewRequests |
|---|---:|---|---:|
| 3 | 300 | În buget | 1 |
| 6 | 600 | Peste buget | 2 |
| 0 | — | isError true | absent |
| 1 | 100 | În buget | 3 |

Toate simulările valide au returnat executionAllowed false. Ultima cerere confirmă că eroarea nu a incrementat contorul. Reluarea de la 1 confirmă resetarea la repornire. Testul verifică invocarea prin MCP direct, fără instalarea pachetului.
