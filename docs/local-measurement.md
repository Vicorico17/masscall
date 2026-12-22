# Masscall · măsurare locală și protecții

## Panou privat pentru simulări între sesiuni

Din `app`, rulează `npm.cmd run preview:aggregate` cu Node 24. Deschide [vizita de probă](http://127.0.0.1:3334/?utm_source=qa&utm_medium=test&utm_campaign=pilot), încearcă exemplul și turul scris. Comanda node local/report.js emite HTML la ieșirea standard, fără a crea un fișier. Nu redirecționa raportul în jurnale și nu păstra copii după expirare. Verificarea automată `npm.cmd run test:aggregate` folosește o bază temporară separată.

Accesul la raport depinde de permisiunile locale. Evenimentele neconfirmate se retrimit la următoarea acțiune sau reîncărcare din aceeași vizită. Nu există autentificare de producție sau citire prin HTTP. Nu distribui baza ori raportul. SQLite păstrează în `output/analytics/simulation.sqlite` identificatori aleatorii de eveniment pentru deduplicarea reîncercărilor și totaluri pe zi UTC, grupă și eveniment permis, pentru azi și cele șase zile precedente. Citirea filtrează datele expirate. Curățarea rulează la pornire și periodic cât timp serverul funcționează. Șterge separat copiile statice expirate. Resetarea din previzualizarea de pe 3333 nu șterge SQLite.

Vizitele și acțiunile din browser sunt orientative, pot fi omise sau repetate. O încercare nu confirmă un apel. Originea și limitele de trafic nu autentifică sursa. Colectorul respinge rezultate de apel, cont și plată. Voturile opționale evaluează turul scris. Istoricul operatorului este limitat la 50 de apeluri, Studio la 20 de identificatori. Evaluările operatorului rămân în browser fără izolare pe cont. Nu introduce informații sensibile. Sugestiile automate nu sunt rezultate verificate. Nu există feedback post-apel de la clienți.

Pentru producție lipsesc stocarea persistentă comună, separarea pe organizații, accesul individual pe roluri, protecția grupelor mici, ștergerea programată și o sursă verificată de feedback cu permisiune și deduplicare. Verifică notificările furnizorilor independent de revenirea în browser sau interogările de stare. Nu importa evaluările locale.

## Test manual în browser pe 3333

Pornește `npm.cmd run preview:local` din `app`. Nu folosi date reale. Deschide [raportul](http://127.0.0.1:3333/metrics) și, dacă dorești să începi de la zero, șterge numai statisticile locale. Într-o filă nouă deschide [vizita de test](http://127.0.0.1:3333/?utm_source=qa&utm_medium=test&utm_campaign=pilot). Alege un răspuns, configurează agentul în spațiul de lucru, continuă în simulator și verifică scenariile. Păstrează aceeași filă pentru acești pași. Revino la raport. Verifică grupa `qa/test/pilot`. Vizita, exemplul, configurarea și verificarea scenariilor ar trebui să aibă câte o vizită. Repetarea unei acțiuni nu crește numărul în aceeași vizită.

Rulează `npm.cmd run test:local` pentru fluxurile simulate cu date fictive. Acestea rulează într-un browser temporar, separat de raportul personal. Testul gratuit simulează indisponibilitatea inițială, verificarea, un cod greșit, acceptarea și starea finală. Niciun buton din tur nu inițiază un apel. Formularul telefonic, autentificarea, generarea AI și plata reale rămân indisponibile în modul local.

## Semnificația indicatorilor

| Eveniment | Condiție |
|---|---|
| visit | Prima pagină a unei vizite în filă. Raportul nu se numără. |
| sample, tour | Alegerea unei replici, respectiv finalizarea turului scris. |
| free_attempt | Cerere cu număr valid și acord bifat, înainte de verificarea serviciului. |
| free_verified | Cererea de apel este acceptată după verificarea codului. |
| free_completed, free_unsuccessful | Interfața observă starea finală completed, respectiv ocupat, fără răspuns, eșuat sau anulat. O convorbire încheiată nu dovedește atingerea obiectivului. Lipsa unui răspuns la verificarea stării nu înseamnă succes. |
| access_started, access_verified | Cerere acceptată și acces verificat. Conturile noi și revenirile au același flux. Nu raportăm înscrieri noi fără dovada creării contului. |
| preview_created, scenario_checked | Exemplu configurat și verificare locală. Nu sunt activări plătite. |
| agent_saved | Prima salvare acceptată în vizită, indicator orientativ de activare. |
| checkout_started, subscription_active | Etape istorice. În această versiune, plata și activarea sunt dezactivate. |
| paid | Interfața nu emite acest eveniment. Un parametru din adresa de întoarcere nu dovedește o plată. |

Pentru fiecare grupă compară vizitele cu etapă finală cu vizitele cu etapă inițială. Nu interpreta aceste numere drept utilizatori unici sau trasee ordonate. O vizită poate avea mai multe rezultate. La 30 de minute fără evenimente începe o vizită nouă. Filtrarea folosește prima pagină din filă și numai categoriile fixe din `local/metrics.js`. Parametrii UTM lipsă devin `direct`, iar valorile necunoscute devin `other`. Nu include date de contact în linkuri.

Doar serverul local în modul offline încarcă modulul. Toate cifrele sunt simulări. Nu există colector extern sau cont de analiză. Cheia `masscall:local-funnel:v1` din sessionStorage conține grupa, etapele văzute și timpii vizitei. În localStorage rămân totaluri pe grupe, cu o fereastră fixă de șapte zile. Expirarea este verificată la acces. Ștergerea manuală afectează doar statisticile. Nu colectăm text, audio, contacte, coduri, URL-uri, identificatori de apel, de sesiune de plată sau de cont în aceste contoare. Stocarea dezactivată, filele simultane și închiderea paginii pot duce la omisiuni. Datele operaționale ale produsului sunt separate.

## Protecții și limite

- Serverul verifică permisiunile declarate pentru apel și înregistrare pe fluxurile care înregistrează. Campaniile reverifică acordurile înainte de apel. Bifarea nu este o dovadă independentă a acordului. Pentru producție trebuie stabilite evidența acordului, retragerea lui și cine poate opera fiecare spațiu.
- Operatorul autorizat poate exclude explicit un destinatar din istoricul apelurilor efectuate. Apelurile directe, campaniile și apelurile Studio către contacte verifică lista comună. Studio verifică și lista spațiului, cu o pauză de cinci minute pentru același destinatar în acel spațiu. Dacă lista nu poate fi citită, apelarea contactului se blochează. Numerele verificate pentru demonstrația proprie și testul personal sunt fluxuri separate. O excludere nu retrage o cerere deja expediată.
- Sunt necesare aceeași bază Redis și aceeași cheie stabilă de pseudonimizare pentru procesele participante. Migrează excluderile înaintea rotației. Nu copia pseudonimele în statistici. Verifică izolarea spațiilor înainte de a partaja o bază.
- TwiML direct anunță identitatea AI și înregistrarea, dacă se aplică, înainte de conexiunea audio. Actualizează puntea compatibilă înaintea generatorului TwiML când se aprobă lansarea. Verifică anunțul, vocea, prima replică și absența dublării în condiții controlate. LiveKit depinde de instrucțiunile modelului. Filtrarea numelui și instrucțiunile contra impersonării nu verifică identitatea companiei și nu garantează comportamentul modelului.
- Puntea directă cere închiderea pentru anumite formulări românești detectate în transcript. Sunt posibile omisiuni și erori. Un refuz vocal nu scrie automat în lista de excludere. Operatorul trebuie să confirme excluderea. Verifică separat nereapelarea după retragerea consimțământului.
- Evenimentele operaționale `masscall.operator` conțin moment, rol, acțiune și rezultat. Nu sunt statistici de achiziție. Codul comun de administrator nu identifică persoana. Înainte de lansare sunt necesare acces individual, jurnal cu acces controlat, retenție și verificarea separată a jurnalelor furnizorilor.

## Înainte de producție

Blochează lansarea până la verificarea momentului înregistrării pe fiecare rută. Apelurile de campanie și cele către clienți pot începe înregistrarea înainte de informarea vocală. Cere dovezi ale permisiunii pentru fiecare destinatar și scop, aplică retragerile pe toate rutele și verifică din nou înainte de inițiere, inclusiv la reluări. Bifele singure nu dovedesc acordul.

1. Definește categoriile, scopul, informarea, consimțământul aplicabil, retenția și ștergerea. Nu publica raportul local. Folosește un colector autorizat separat, cu validare strictă, limitare de trafic și mediu stabilit de server. Separă complet testele de producție. Nu transmite parametri liberi, contacte, înregistrări sau identificatori de furnizor. Verifică și jurnalele HTTP.
2. Numără înscrierea doar la crearea verificată a unui cont și activarea la prima salvare persistentă. Pentru apeluri și venituri folosește notificări autentificate, deduplicate și reconciliate pe server. Ține evidența necesară deduplicării separat de analiză. Testează reîncercări, notificări în ordine inversă, plăți amânate, reduceri, rambursări și abandonarea paginii de întoarcere.
3. Înainte de trafic real verifică în medii de probă separarea codurilor de verificare între fluxuri, sesiunile simultane de checkout, reluarea sarcinilor premature sau dezactivate, limitele de consum și cazurile cu rezultat de apel incert. Estimarea campaniei nu plafonează factura. Sunt necesare teste autorizate separate pentru furnizori, voce, oprire, notificări și plăți.
