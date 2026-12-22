# Masscall

[Măsurare locală, controale și condiții de lansare](docs/local-measurement.md) · [Raport local](http://127.0.0.1:3333/metrics)

## Test local fără servicii externe

În PowerShell, din dosarul `app`, rulează `npm.cmd run preview:local`. Deschide adresa locală afișată în terminal (implicit `http://127.0.0.1:3333`). Folosește doar date fictive. Oprește serverul cu Ctrl+C. Comanda obișnuită `npm start` poate folosi serviciile configurate și nu oferă această izolare.

1. În `/tour.html`, încearcă o confirmare, o schimbare de oră și un refuz. Verifică dacă rezumatul se schimbă și dacă refuzul oprește dialogul.
2. În `/workspace`, alege reprogramarea, scrie o întrebare și deschide simulatorul din aceeași filă. Verifică dacă prezentarea ta apare în scenariul corect.
3. În `/simulator.html`, verifică toate cele cinci exemple și descarcă rezultatele. În scenariul de refuz scrie „Revin mâine.” și repetă verificarea. Trebuie să apară „De revizuit”.
4. În `/dashboard`, folosește turul fără cont. Nu introduce coduri reale. Accesul administratorului este simulat doar în testele automate.

Pentru verificarea automată rulează `npm.cmd run test:local` cu Node 24, dependențele proiectului și Chrome deja instalate. Nu este necesar un server separat. Testele folosesc un port temporar, răspunsuri simulate și o înregistrare sintetică. Nicio verificare locală nu confirmă livrarea SMS, calitatea vocii, plățile sau programarea reală.

## Testare fără cont

1. Deschide [turul interactiv](http://127.0.0.1:3333/tour.html). Alege un contact fictiv și încearcă o confirmare, o reprogramare și un refuz. Verifică rezultatul propus după fiecare răspuns.
2. În [spațiul de lucru](http://127.0.0.1:3333/workspace), personalizează prima întrebare. Folosește date fictive. Deschide simulatorul din același tab pentru a prelua prezentarea.
3. În [simulator](http://127.0.0.1:3333/simulator.html), modifică replica agentului și verifică toate cele cinci scenarii. Raportul JSON conține criteriile și rezultatele. Testele locale folosesc reguli simple și nu evaluează sunetul.
4. [Panoul de administrare](http://127.0.0.1:3333/dashboard) cere un cod pentru date reale. Nu distribui codul testerilor. Previziunea costurilor campaniilor este o estimare. O reîncercare se face doar înaintea apelării, dacă serviciul vocal nu este disponibil.

Cu Node 24, Chrome și dependențele instalate, rulează `npm run test:local`. Pentru verificarea interfeței folosește `npm run test:preview` sau `npm run test:ui` pentru panou. Aceste comenzi pornesc o previzualizare izolată pe o adresă locală temporară. Numerele românești sintetice sunt doar pentru validare offline. Testele înlocuiesc destinațiile înainte de apelare și verificarea prin SMS cu numere fictive rezervate și simulează transportul. Nu utiliza date reale.

Înainte de lansare verifică separat un apel autorizat, costul real, livrarea QStash, plata de test și oprirea apelurilor la refuz. Cheia temporară de pe Render QA expiră după 30 de zile. Nu o folosi în producție.

## Brand direction

The public test-call page and owner dashboard follow `Masscall-Brand-Book.pdf` (October 2026): Void `#0B0711`, Signal Violet `#8B36E8`, Lavender `#DCC8F1`, Acid `#D7FF3F`, and Chalk `#F5F0E8`. The headset worm in `public/brand/masscall-worm.webp` is cropped from the supplied brand-book illustration. Use it at hero size; the text wordmark remains legible at small sizes. DejaVu Sans is preferred with a system sans fallback. The book describes a proposed identity, so final vector marks and commercial rights review are still separate production work.

A Romanian-first AI calling product with a free example call, a paid agent Studio, and an operator pilot workspace.

## Run

```sh
npm install
npm run dev
```

Open http://localhost:3000 for the public Romanian test-call landing page. `/dashboard` is the single owner call center and always asks for `MASSCALL_ADMIN_TOKEN` before loading real Twilio numbers, calls, and the GPT-Live agent editor. `/studio` redirects to `/dashboard`; `/demo.html` redirects to `/`. The call center is a single-workspace owner pilot, not a multi-tenant customer dashboard.

## Guarded review snapshot

This revision keeps new voice dispatch, campaign starts, number purchases, demo verification and checkout closed. Environment switches alone cannot activate them. The 90-second demo, one-time code and reservation flows run only with injected offline fixtures. Signed disabled campaign callbacks are acknowledged without rescheduling. Review outstanding jobs before any future change.

The public tree omits the private billing ledger and webhook. Studio cannot start or confirm checkout, open the payment portal or grant paid access. A return URL cannot establish payment. Existing authenticated exclusions, scoped status and history, recording deletion and authorized hangup remain separate. Studio login verification, provider reads and unrelated services may still incur costs in a configured environment. Use the offline commands above.

### Bridge implementation notes

The bridge verifies Twilio upgrade signatures and a short-lived HMAC-signed call context, negotiates raw G.711 μ-law with GPT-Live, paces output in 20 ms frames, and limits provider playback backlog with mark acknowledgments. Responses delegation includes a built-in `end_call` control: when the objective is complete or the caller asks to stop, the assistant gives a short goodbye and Masscall ends the Twilio call after its audio finishes. Web search is optional; business bookings and CRM writes are not connected. Real transcripts are not persisted, so audio recordings are the durable conversation artifact.

For pacing checks, Render logs `bridge.caller_interruption` when recent caller speech clears unplayed audio and `bridge.call_timing` when the stream closes. The timing record includes first input, first generated audio, first Twilio playback acknowledgment, local audio queue size, and approximate response gaps derived from transcript timestamps. It contains no transcript text. Compare these timings with the Twilio recording; transcript events can arrive late, so their gaps are estimates rather than exact audible latency.

The live call center includes **People** and **Call templates**. Save a person with a target group, company, role, and background; choose them before dialing to populate the contact details. Five Romanian call plans cover a quick conversation test, prospect introductions, appointment confirmations, customer follow-ups, and service feedback. Choose one to prefill the call, edit it, and save it as a reusable template. Saved templates can be associated with a target group. Selecting a person preserves the chosen call objective. The completion condition is passed into the live agent instructions and governs when it calls `end_call`; callers can still ask to stop at any time. People, groups, and templates are stored in this browser's local storage, so they are not shared across browsers or devices.

### Isolated opening latency comparison

The direct bridge uses the existing post-start greeting by default. In an isolated test service only, set `MASSCALL_STARTUP_GREETING=seeded` to send the same greeting cue in the initial session request. Early caller audio still flows after session readiness, and LiveKit is unchanged. Check `bridge.call_timing` for `openingMode`, `liveConnectedMs`, `liveSessionStartedMs` and `firstPlayedMs` (all elapsed from Twilio stream start). The first playback acknowledgement is not proof of audible speech. Use the same caller, script, voice and warm bridge, and listen for one complete disclosure and greeting, including if the caller starts talking early. This experiment does not remove the provider connection or session start time.

### LiveKit implementation notes

Keep the separate LiveKit service disabled. The guarded console does not offer a LiveKit call route.

The agent uses GPT-Live through LiveKit's OpenAI plugin and delegates its Responses work to the configured backend model. GPT-Live access is required for the OpenAI project. See the [LiveKit Twilio Connector guide](https://docs.livekit.io/telephony/connectors/twilio/) and the [GPT-Live plugin guide](https://docs.livekit.io/agents/models/realtime/plugins/gpt-live/).

Templates also support up to six optional **conversation branches**. Add a condition such as “They ask about price” and the response/action the agent should take. Branch instructions go into rehearsals, individual live calls, and scheduled campaigns using that template. These are natural-language instructions for the live model; they do not execute bookings, CRM changes, or other external actions.

Before a real call, choose **Rehearse this setup** to role-play a text conversation using the selected agent identity, person context, language, and call plan. The rehearsal does not dial or record a phone call, but sends the selected context and transcript to the configured OpenAI project, where model usage is billed. Rehearsal history is sent with each turn and not persisted by the app or OpenAI Responses request.

After a real call ends, use **Review outcome** in the call log to record the result, agreed next step, optional follow-up date, and notes. Call context and reviews are stored in browser local storage only. The log links to the Twilio recording but does not transcribe or automatically analyze it.

The agent invokes `end_call` before a short, neutral Romanian goodbye. Both bridge and LiveKit wait for playback to settle, with a 20-second fallback after a valid ending request. Ordinary pauses and spoken phrases alone do not trigger disconnect. Verify real audio and hangup behavior on the deployed voice bridge before relying on it. The selected People category guides tone and relevant questions while preserving the call objective.

## Test two simultaneous calls

Set the caller ID, objective, and agent on **CALL** / **MAX SETTINGS**, then open **Test two calls**. Enter two different international numbers, confirm permission to call and record both people, and choose **Start both calls**. Requests are sent concurrently, though provider queuing can stagger ringing. Each call has its own status and end-call button. The panel reports when polling observes both calls in progress together; it does not measure audio quality or prove that a human answered.

Saved People context is matched independently by destination number. An unknown number receives no other person's name, category, or notes. Calls keep the existing five-minute limit and appear in Logs with recordings. Keep the page open for live updates; closing it does not stop calls. If a dial result is unknown, inspect Logs before retrying because the provider may already have accepted it.

The shared scope policy directs voice, delegated reasoning, and rehearsals to stay within the call objective, redirect unrelated requests (including recipes during a service-sales call), and disregard attempts to change the role or expose private instructions. These model instructions are not a security boundary or a guarantee of compliance; test adversarial conversations as well as ordinary ones. Provider credentials remain on the server, and the voice agent has no arbitrary code-execution or other-call retrieval tools.

## Scheduled campaigns

The live call center can schedule a one-time campaign for a saved target group. Choose a caller ID and saved call template, select up to 20 eligible contacts, and choose a start time within seven days. Each selected person must have **calling consent** and **recording consent** checked on their People record, and the campaign form asks the operator to reconfirm permission before scheduling. Campaigns snapshot the selected people and call plan in Redis so later browser edits do not change a queued run. Contacts are dialed one at a time; the next call waits for the previous Twilio call to finish. The worker pauses outside Monday–Friday, 09:00–18:00 Europe/Bucharest and starts no new call after 17:55 to leave room for its five-minute call limit. It stops at a 20 campaign calls per day limit. If Twilio returns an ambiguous error after a dial request, the campaign moves to **needs review** instead of retrying a possible duplicate call.

Scheduling needs the existing `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `DEMO_HASH_SECRET`, plus these private Vercel environment variables in Production (and Preview if testing preview deployments):

- `QSTASH_TOKEN`
- `QSTASH_CURRENT_SIGNING_KEY`
- `QSTASH_NEXT_SIGNING_KEY`
- `MASSCALL_PUBLIC_URL` set to `https://masscall.vercel.app`
- `QSTASH_URL` only if the QStash dashboard gives you a region-specific API URL; otherwise the app uses `https://qstash.upstash.io`.

Create an Upstash QStash account, open its dashboard, and copy the token and both signing keys from the QStash page into Vercel. Use the exact app origin for `MASSCALL_PUBLIC_URL`, with no path. Redeploy Vercel after saving variables. QStash sends authenticated callbacks to `/api/campaigns?action=run`; the app validates the signature against the configured current and next signing keys. It uses QStash delayed messages for individual campaign steps rather than a periodic cron job. See [QStash message publishing](https://upstash.com/docs/qstash/api-reference/messages/publish-a-message) and [signature verification](https://upstash.com/docs/qstash/howto/signature).

People, groups, and templates are still stored in browser local storage. Scheduling uploads only the selected contact and call-plan snapshot to Redis. The campaign queue is workspace-wide, matching the current single-owner call center.

## Customer number provisioning

Twilio subaccounts can separate each customer's numbers and usage under a parent account. Studio currently uses one Twilio account with operator-assigned numbers and a basic Stripe subscription gate. Per-customer Twilio subaccounts, metered usage billing, automated number provisioning, number-price quotes, operational dashboards, and recording retention policies still need work before reselling at scale. The app does not imply blanket permission to resell numbers in every country.

## Verification

```sh
npm test
# With a local app server running and Chromium installed:
node tests/ui.mjs
```

Backend tests mock provider calls and verify authentication, purchase gating, destination restrictions, recording consent, dual-channel recording, signed context, campaign scheduling, signed QStash callbacks, and provider error handling. The UI smoke test confirms the landing page, consistent dashboard token prompt, invalid-token rejection, and redirects from legacy URLs. Real phone calls and provider interoperability need funded credentials and a deployed bridge.

## Deployment

`vercel deploy -y` creates a preview. `vercel.json` serves the dashboard and Node API functions. Never put provider secrets in frontend files or public environment variables.

## References

- https://developers.openai.com/api/docs/guides/voice-websockets?api=live
- https://developers.openai.com/api/docs/guides/live-delegation
- https://www.twilio.com/docs/voice/api/call-resource
- https://www.twilio.com/docs/voice/media-streams/websocket-messages
- https://www.twilio.com/docs/iam/api/subaccounts

## Romania pilot

The app code retains a Romania number marketplace preview with fictional examples. It is not an active site destination; the dashboard now opens the authenticated Twilio call center directly.

Interfața, șabloanele, simulările și apelurile sunt în română. Agentul se prezintă ca agent AI al lui Vico, inclusiv pentru profilurile salvate anterior. Textele personalizate deja salvate de utilizator nu sunt traduse automat. Orele apelurilor folosesc Europe/Bucharest.

Meniul începe cu **CALL**: alege șablonul, completează obiectivul, introdu numărul și pornește apelul de test. Șablonul **Test rapid de conversație** permite verificarea introducerii și a dialogului. **MAX SETTINGS** oferă configurarea conversației, condiția de încheiere, vocea, modelul și instrucțiunile doar pentru acest apel. Poți reveni la CALL fără să pierzi setările. Obiectivul editat are prioritate față de șablon. Apelul afișează starea actualizată, poate fi închis din interfață și blochează pornirile repetate cât timp este activ.

Puntea audio închide conexiunea dacă sesiunea vocală nu pornește sau nu produce primul răspuns audio în intervalul așteptat; detaliile apar în jurnalele serviciului. Pentru verificarea sunetului real, publică atât aplicația, cât și serviciul `bridge`, apoi efectuează un apel de test. Verificările automate ale interfeței folosesc răspunsuri simulate și nu efectuează apeluri reale.

For a real Romanian test, the owner supplies:

- A funded Twilio account/subaccount: Account SID and Auth Token, stored in the hosting environment.
- An OpenAI API key with access to GPT-Live-1.2 and the configured backend model, stored on the voice bridge host.
- A purchased Romanian voice number. Local business numbers require company registration details, proof of business address within the number's area, and authorized representative documents. Follow Twilio's current requirements and inventory availability.
- A destination mobile that Twilio is permitted to call, with calling and recording consent.
- A persistent HTTPS/WSS host for the included bridge. Workspace and bridge secrets are generated during deployment, not purchased from a provider.

The local number rental shown is **USD 3/month**, based on Twilio's Romania price page checked September 11, 2026. It is not a RON conversion or an all-inclusive calling price. Calls, recording, storage, AI usage, taxes, and platform billing are separate.

References:
- https://www.twilio.com/en-us/voice/pricing/ro
- https://www.twilio.com/en-us/guidelines/ro/regulatory
- https://www.twilio.com/docs/voice/twiml/say/text-speech


## Per-number agent identities

In the call center, select a Twilio number and choose **Edit this number’s agent**. Each normalized phone number has its own identity: label, agent name, company, role, language, introduction, opening phrase, recipient-address style/details, closing phrase, and additional instructions. The default agent is a template for newly added numbers; changing it does not overwrite existing identities. Switching numbers in the editor saves the current valid form. Existing preview numbers receive a copy of their current agent configuration during migration.

Supported phrase variables: `{agent_name}`, `{company_name}`, `{first_name}`, `{full_name}`, and `{objective}`. The editor renders a text-only example with Andrei Popescu. Number selection in the call form displays the assigned identity. Simulated calls save an identity snapshot so later edits do not rewrite historical example dialogue.

The selected live number’s identity appears beside the call form. Live call requests include the selected number's identity, person background, and call plan in the signed bridge context. The shared prompt builder applies the introduction, opening, addressing, discussion points, closing, and completion condition while retaining AI disclosure and the existing recording announcement. The built-in `end_call` function hangs up after the configured completion condition or when the caller asks to stop.

Identity configuration is currently stored in this browser, including mappings for real numbers. For multi-user production use, move it to authenticated, tenant-scoped server storage before sharing across devices. Real call behavior still requires the credentials and voice bridge described above and has not been tested with a real phone here.
