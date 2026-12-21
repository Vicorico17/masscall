# Masscall — plan de lansare

## P0 · Înainte de primul apel

1. **Demonstrație fără număr.** Bland oferă conversații de test prin chat. Când telefonia e indisponibilă, oferim în schimb o conversație scrisă, cu răspunsuri prestabilite pentru confirmare, reprogramare și refuz. Criteriu de acceptare — toate ramurile funcționează pe mobil, fără SMS, microfon sau date personale. [Bland](https://docs.bland.ai/api-v1/get/pathway-session)
2. **Verificare înainte de apel.** În modurile Simplu și Complex, afișăm expeditorul, destinatarul mascat, scopul, costul estimat dacă există tarife, acordul și butonul de oprire. Blocăm apelul la lipsa acordului sau a conexiunii. Testăm întâi cu un singur număr autorizat.
3. **Regresii vocale.** Urmăm practica testelor de voce de la [Vapi](https://docs.vapi.ai/test/voice-testing) și a rulărilor repetate de la [Retell](https://docs.retellai.com/test/run-tests). Comparăm modelul vechi și cel nou pe aceleași cinci situații în română — confirmare, schimbare de oră, întrerupere, liniște și refuz. Câte trei rulări fiecare. Măsurăm timpul până la primul sunet, costul pe conversație și obiectivele îndeplinite. Orice refuz ignorat sau promisiune de rezervare fără integrare blochează lansarea.

## P1 · Pilot cu operator

- Din demonstrație deschidem un șablon completat în editor. Măsurăm câți vizitatori trec de la exemplu la repetiție și apoi la primul apel autorizat, fără numere în telemetrie.
- După apel afișăm rezultatul, motivul încheierii și pasul următor. Operatorul validează înainte de actualizarea agendei. Testăm că un refuz exclude contactul din reluări.
- Înainte de campanii verificăm semnăturile, deduplicarea, anularea și plafonul de cheltuieli. Rulăm cu telefonia simulată înaintea unui lot restrâns.

## P2 · Extindere

Publicăm tarife după măsurarea costurilor reale. Adăugăm transfer către un operator cu program de lucru și soluție de rezervă, apoi sincronizare cu agenda și CRM. Verificăm că o reluare nu dublează programarea.
