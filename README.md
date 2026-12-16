# visit-alert

Bot Telegram per [PrenotaSalute](https://prenotasalute.regione.lombardia.it/prenotaonline/) (Regione Lombardia):

- **`/anticipa`** (prima `/avvia`, che funziona ancora): mostra le date **prima** dell'appuntamento già
  prenotato in tutte le strutture della provincia (si possono restringere, e con 📍 si cambiano le province,
  anche tutte); con **✅ Avvia il
  controllo** avvisa quando se ne libera una nelle strutture scelte;
- **`/cerca`**: cerca una visita nelle zone, nel periodo, nella fascia oraria e nelle strutture scelti e mostra
  le **prime 10 date**; solo se lo chiedi (🔔) ripete la ricerca e avvisa quando ne compaiono di migliori;
- **📅 Prenota**: sotto le date, un pulsante per prenotarle, **solo dopo una conferma esplicita** (vedi
  "Prenotazione"); dopo, **🔎 Cerca date migliori** o **⏪ Anticipa** per anticipare ancora;
- **`/disdici`**: disdice una visita prenotata, **solo dopo una conferma esplicita** (vedi "Disdetta").

Funzioni Vercel senza framework (TypeScript, moduli ESM, regione `fra1`), database Turso, solo chiamate HTTP
alle API interne del sito: nessun browser. I giri del cron leggono e basta; si prenota e si disdice solo dai
pulsanti, dopo la conferma (quando si sposta, il vecchio appuntamento lo annulla il sito).

## Prenotazione

Sotto ogni elenco di date (notifiche, `/anticipa`, `/date`, risultati di `/cerca`) le prime 10 sono numerate e hanno
un pulsante **📅 N**:

1. **📅 N** → il bot mostra data, ospedale e reparto e le avvertenze: se la ricetta è già prenotata, *il sito
   annulla automaticamente l'appuntamento attuale* (testo del sito: "confermando una nuova prenotazione,
   l'appuntamento precedente verrà automaticamente annullato"); il ticket si paga se non ci si presenta senza
   disdire almeno 2 giorni lavorativi prima. Pulsanti **✅ Prenota** (o **🧪 Prova**) e **❌ No**.
2. **✅ Prenota** (entro 10 minuti, un tentativo alla volta per controllo) → in un'unica sessione: accesso,
   ricetta, la stessa ricerca dei giri nelle zone del controllo, la data con lo stesso giorno/ora e presidio
   (e agenda, se ce ne sono più d'una), poi `pgpcitt_conferma_disponibilita`.
3. Esito: **prenotato** (nuovo appuntamento, codice CUP, importo), **non più disponibile**, o l'errore del sito.
4. Dopo una prenotazione il controllo o la ricerca di prima finisce e al suo posto c'è un controllo del nuovo
   appuntamento **non monitorato** (strutture: quella del nuovo appuntamento più quelle scelte prima), con:
   - **🔎 Cerca date migliori** (`ap:`): un giro adesso e la stessa schermata di `/anticipa` (date prima del
     nuovo appuntamento con i 📅, strutture da scegliere, **✅ Avvia il controllo**);
   - **⏪ Anticipa (controllo continuo)** (`m:`): il cron parte subito, con le strutture del controllo;
   - **🗑 Disdici** e **✖️ Chiudi**.

   Senza tocchi il cron non lo ripete e dopo un'ora si cancella.

La richiesta (`ConfermaDisponibilita` del sito, confrontata con una prenotazione fatta dal sito il 25/11/2026):
`{codiceFiscale, disponibilita: [{selezionabile, appuntamento, prestazioni: [prestazione dell'appuntamento],
richiesta, primaDataProposta}], appuntamenti: [], zona, ricetta (come nella ricerca, con appuntamenti: null),
tipoPrestazione, recapiti}`. Gli oggetti si costruiscono come i modelli AngularJS del sito
([lib/modelli-sito.ts](lib/modelli-sito.ts): Disponibilita, Appuntamento, Ue, Presidio, PuntoIndirizzo,
Indirizzo con `coordinate {latitude, longitude}` da `x`/`y`, Azienda, Risorsa, Ricetta, Zona…), non si
rimandano quelli grezzi della ricerca: con quelli grezzi il sito risponde `ERROR.UNHANDLED` (due prove reali il
25/11/2026). `prestazioni` contiene la prestazione dell'appuntamento (il sito la mette nella finestra di
verifica); `appuntamento.ricetta` è una Ricetta vuota con `iup`, `iurp` e `modulo: {id, tipo}`. `richiesta` è il
codice che lega la data alla ricerca appena fatta: per questo si rifà la ricerca.

Se il sito rifiuta la conferma, nei log di Vercel va `{"conferma_rifiutata": {codice, dettaglio, trattenuta,
richiesta}}`: il testo dell'eccezione del sito ripulito (email, codici e numeri lunghi sostituiti) e la
struttura mascherata della richiesta. Il primo tentativo reale (25/11/2026) è stato rifiutato con
`ERROR.UNHANDLED`, prima di queste correzioni.

**Date trattenute.** Ogni ricerca di disponibilità trattiene per qualche minuto (più di 5, al massimo circa 15:
prova del 25/11/2026 con ricerche a 0 s, 22 s, 5 e 10 minuti) la **prima** data che propone: una ricerca subito
dopo, del bot o di chiunque sul sito, non la vede; le altre date restano visibili. Quindi la data migliore di una
notifica può non comparire sul sito per qualche minuto, e la ricerca fatta al momento di prenotare può non
vederla. Per questo i giri e `/anticipa`/`/cerca` salvano (cifrate) le disponibilità grezze delle prime 10 date con
l'ora (`contesto.proposte`): se la ricerca nuova non trova la data e la proposta ha meno di 20 minuti, si conferma
con quella (la sua `richiesta` è quella che la trattiene). Se il sito la rifiuta non cambia nulla.

Dopo una prenotazione riuscita la ricetta **non** si sblocca (il sito fa lo stesso); dopo un rifiuto del sito sì.
Se la conferma non riceve risposta (rete), non si sblocca e si invita a controllare su PrenotaSalute.

**Modalità prova** (default, finché `PRENOTAZIONE_REALE` non è `1`): tutto tranne la conferma; il pulsante è
🧪 Prova, la risposta dice "Non ho prenotato nulla" e nei log di Vercel va la struttura della richiesta con i
valori mascherati (`{"prova_prenotazione": …}`: stringhe come `<s:lunghezza>`, salvo date e codici).

## Disdetta

`/disdici N` (l'appuntamento di un controllo), il pulsante **🗑 Disdici** dopo una prenotazione, oppure
`/disdici CODICEFISCALE CIFRE NRE` (messaggio cancellato subito; i dati si salvano cifrati come controllo non
monitorato, che si cancella da solo dopo un'ora) → il bot mostra l'appuntamento e le avvertenze (non si torna
indietro; ticket entro 2 giorni lavorativi) con **🗑 Sì, disdici** (🧪 Prova in modalità prova) e **❌ No**.
La conferma vale 10 minuti e solo se l'appuntamento del controllo è ancora quello.

Come il sito (AppuntamentoConfermaAnnullaController → AppuntamentoVisualizzaService.annulla): in una sessione
con la ricetta, l'appuntamento con quella data (attivo e futuro, più quelli associati) dalla ricetta, poi
`pgpcitt_annulla_appuntamento` con `{codiceFiscale, appuntamenti: [Appuntamento del sito], appuntamentiAnnullati:
[]}`. Dopo una disdetta riuscita la ricetta non si sblocca (come il sito) e i dati del controllo si cancellano;
dopo un rifiuto si sblocca (log `disdetta_rifiutata`). Le richieste in lista d'attesa (MOSA) no: dal sito.
La modalità prova vale anche qui (`prova_disdetta` nei log).

## Come funziona

```
Telegram ──webhook──▶ /api/telegram ──▶ /anticipa CF CIFRE NRE ──▶ giro sul sito ──▶ Turso (dati cifrati)
cron-job.org ──▶ /api/controlla ──▶ per ogni controllo: giro sul sito ──▶ date nuove prima dell'appuntamento ──▶ Telegram
```

A ogni giro, per ogni controllo:

1. accesso al sito con codice fiscale e ultime 5 cifre della tessera;
2. la ricetta (NRE) con il suo **appuntamento futuro** (data, presidio, agenda);
3. le disponibilità nella zona (provincia) del presidio, per lo stesso tipo di prestazione;
4. le date **prima** dell'appuntamento **nelle strutture scelte** (`contesto.presidi`; senza scelta, quella
   dell'appuntamento): se ce n'è almeno una mai notificata arriva un messaggio con tutte (🆕 le nuove). Le date
   in un'altra struttura hanno il suo nome, quelle in un'altra agenda dello stesso presidio sono segnalate;
5. sblocco della ricetta elettronica (sempre, anche dopo un errore).

### Anticipare (`/anticipa`)

`/anticipa CF CIFRE NRE [O|Z]` (messaggio cancellato subito; `/avvia` è il nome di prima e vale ancora) → un
giro nella provincia del presidio, poi un messaggio con l'appuntamento, le date libere prima (con i 📅 per
prenotarle) in **tutte le strutture** della provincia (`contesto.tutteStrutture`: anche quelle che avranno date
in futuro) e un pulsante per ogni struttura con date (le prime 40 per data, con quante date e la prima), tutte
spuntate. Toccando una struttura (`a:<id>:<presidio>`) la si toglie o la si aggiunge, e da lì la scelta è a mano
(`contesto.presidi`, almeno una, senza limite); **🏥 Tutte le strutture** (`at:<id>`) torna a tutte, **🏥 Solo
la struttura dell'appuntamento** (`am:<id>`) tiene solo quella. Le date si aggiornano a ogni tocco.
**📍 Cambia provincia** (`az:<id>`) mostra le zone del sito (lette al primo giro, `contesto.zoneSito`) con quelle
attuali spuntate: se ne scelgono quante si vuole, anche **🗺 Tutta la Lombardia** (`azz:<id>:<zona|tutte|
nessuna>`), e **🔎 Cerca qui** (`azok:<id>`) fa un giro in quelle zone e torna alle strutture (con una scelta a
mano restano solo le strutture che hanno date lì; se non ne resta nessuna si passa a tutte); **↩️ Indietro**
(`azx:<id>`) lascia tutto com'era. **✅ Avvia il controllo** (`m:<id>`) mette il controllo nel cron (le date già
mostrate non si rimandano). **✖️ Annulla** cancella i dati. Fino ad allora il controllo non è monitorato e si
cancella dopo un'ora.

Ogni struttura si mostra con la sigla della provincia (es. "POLIAMBULATORIO … (PV)", da
`unitaErogante.presidio.puntoIndirizzo.localita.siglaProvincia`, salvata come `presidio.provincia`) negli elenchi
di date, nei pulsanti delle strutture, nelle conferme e in `/stato`; le date salvate prima ne sono senza fino al
giro dopo.

**Tante zone.** Ogni zona è una ricerca sul sito da 5-15 secondi a ogni giro (con 13 zone, un paio di minuti a
controllo e 13 ricerche ogni 15 minuti, ciascuna delle quali trattiene per qualche minuto la sua prima data). Le
funzioni hanno 300 secondi (`vercel.json`); un giro o una ricerca, oltre la scadenza (240 s dall'inizio del giro
del cron, o 230 s da quando parte per i comandi del bot), non comincia altre zone: le salta, le segnala ("zona
(tempo)") e sblocca la ricetta prima che la funzione venga fermata, perché una funzione interrotta lascerebbe la
ricetta bloccata sul sito. Il cron non comincia un altro controllo dopo 120 s (i saltati vanno al giro dopo).

Il giro di un controllo cerca nelle zone scelte (`contesto.zone`, una ricerca per zona; senza scelta la zona del
presidio dell'appuntamento); con più zone una che fallisce non ferma le altre. Le date di tutte restano in
`contesto.dateZona`. Anche la prenotazione con 📅 cerca la data in quelle zone. Dopo una prenotazione il nuovo
controllo tiene le province e le strutture di prima (tutte, se erano tutte; per `/cerca`, quelle dei filtri) più
la struttura del nuovo appuntamento. I controlli della prima versione (senza `presidi`, `zone` né `monitora`) restano monitorati
sulla struttura dell'appuntamento.

Se l'appuntamento cambia (spostato da te) il bot lo dice e da lì confronta con quello nuovo; se la ricetta non ha
più un appuntamento futuro il controllo si ferma e i dati si cancellano. Dopo 3 errori di fila arriva un avviso
(e un altro quando torna a funzionare); la sala d'attesa attiva del sito non conta come errore: si salta il giro.

### Ricerca nuova (`/cerca`)

Procedura guidata: `/cerca CF CIFRE NRE [O|Z]` (messaggio cancellato subito) → il bot legge la ricetta e le zone
del sito, poi chiede con i pulsanti:

1. **prima visita o controllo**, solo se dalla ricetta non si capisce (senza appuntamento non c'è un'agenda con
   cui verificarlo, come fa `/anticipa`);
2. **zone**: le 13 del sito (le province, con Milano città e Milano provincia separate), quante si vuole, anche
   **🗺 Tutta la Lombardia**: ogni zona è una ricerca sul sito da 5-15 secondi (vedi "Tante zone");
3. **periodo**: da subito, entro 30/60/90 giorni, entro 6 mesi, oppure scritto (`01/12/2026-31/01/2027`,
   `15/1-28/2`, `01/12/2026`);
4. **fasce orarie**, anche più di una (al massimo 8): pulsanti 7–9, 9–11, 11–13, 13–15, 15–17, 17–20 da
   accendere e spegnere, più quelle scritte a mano (`8-9:30`, o più insieme: `8-10, 14:30-16`), che diventano
   pulsanti spuntati; poi Avanti. Nessuna fascia = tutto il giorno. Una data va bene se sta in una qualsiasi
   fascia (estremi inclusi). Al sito si chiede mattina e/o pomeriggio secondo le fasce (il confine non è
   documentato, si chiede largo) e l'orario esatto si filtra dopo. Le ricerche salvate con la prima versione
   (una sola fascia `oraDa`/`oraA`) si leggono ancora;
5. **strutture**: con Avanti dopo l'orario il bot fa la ricerca in tutte le zone e mostra un pulsante per ogni
   struttura che ha date con quei filtri (le prime 40 per data, con quante date e la prima); se ne scelgono
   quante si vuole, nessuna = tutte (`filtri.presidi`);
6. riepilogo e **✅ Cerca**: prime 10 date in ordine nelle strutture scelte, con i pulsanti 📅 per prenotare e,
   sotto, **🔔 Avvisami di date migliori** e **✖️ Chiudi**. Se la ricerca del passo 5 ha meno di 10 minuti vale
   quella (una ricerca subito dopo non vedrebbe la data migliore, trattenuta dalla prima); altrimenti si rifà.
   Nella bozza si tengono le proposte delle prime 10 date e delle prime 2 di ogni struttura.

La ricerca si salva (cifrata) come controllo in modalità `cerca` **non monitorato** (`contesto.monitora: false`):
i dati servono ai pulsanti 📅, ma **il cron non la ripete**. Senza 🔔 si cancella dopo un'ora (al primo giro del
cron), con ✖️ subito; `/stato` la mostra come ⏸ con l'ora di cancellazione e `/date N` la rifà una volta.
**🔔** chiede **fino a che data** avvisare: una data fissa scritta in chat (`31/01/2027`, `31/1`: avvisi solo per
date **prima** di quel giorno) oppure **Qualsiasi data** (`ml:<id>:0`, resta il periodo scelto). Il limite
diventa la fine del periodo della ricerca (`filtri.al` = il giorno prima della data scritta), anche nella
ricerca sul sito; una data passata o prima dell'inizio del periodo si rifiuta. La domanda
aspetta la risposta nella tabella `bozze` (al posto di una procedura `/cerca` in corso). Solo dopo la risposta il
cron la ripete: arriva un messaggio con le prime 10 date (🆕 le nuove) quando ce n'è una mai mandata e, se
l'elenco era già di 10, migliore dell'ultima. Le ricerche salvate prima di questa modifica (senza
`monitora`) restano monitorate.

La procedura sta nella tabella `bozze` (cifrata) e scade dopo un'ora; i pulsanti di un passo vecchio non fanno
nulla. La ricetta già prenotata si può
cercare lo stesso (per trovare di meglio altrove); se invece viene prenotata **dopo** l'avvio della ricerca, la
ricerca si ferma e i dati si cancellano.

**Prima visita o controllo.** Il sito lo vuole sapere (`O`/`Z`). Come il sito, lo si ricava dalla ricetta
(campo apposito, "(PRIMA VISITA)"/"(CONTROLLO)" nella descrizione, esenzione per patologia); se non basta si
prova `O` e si verifica che le date siano nell'agenda dell'appuntamento, altrimenti `Z`. Il risultato si salva
al primo `/anticipa`. `/anticipa … O` o `/anticipa … Z` lo forza.

## Comandi

| Comando | Cosa fa |
|---|---|
| `/anticipa CODICEFISCALE CIFRE NRE [O\|Z]` | anticipa una visita prenotata (vedi sopra; `/avvia` vale ancora). CIFRE = ultime 5 cifre della tessera sanitaria. Il messaggio si **cancella subito** (anche se sbagliato o da chi non è abilitato); il bot fa un giro, mostra appuntamento, date anticipate e strutture, e parte con ✅ Avvia il controllo. Un nuovo `/anticipa` con lo stesso NRE sostituisce il precedente |
| `/cerca CODICEFISCALE CIFRE NRE [O\|Z]` | ricerca nuova con procedura guidata a pulsanti (vedi sopra): una volta sola, monitorata solo dopo 🔔. Messaggio cancellato subito |
| `/stato` | stato del cron (🟢/🟠/🔴) e dei propri controlli e ricerche: appuntamento o filtri, prima data, ultimo esito |
| `/date [N]` | controlla adesso e mostra le date (anticipate, o le prime 10 della ricerca) |
| `/stop [N]` | ferma il controllo o la ricerca e **cancella** i suoi dati |
| `/disdici [N]` o `/disdici CODICEFISCALE CIFRE NRE` | disdice la visita prenotata, dopo la conferma (vedi "Disdetta") |
| `/aiuto` | come si usa |
| `/id` | il proprio ID Telegram e quello della chat (risponde a tutti) |

`N` serve solo con più controlli attivi. Il bot risponde solo agli utenti di `TELEGRAM_UTENTI` e scrive nella chat
da cui è partito `/anticipa` (o `/cerca`).

## Dati

Turso, tre tabelle:

- `controlli`: in chiaro solo ID, chat, utente, modalità (`anticipa`/`cerca`), tipo (`O`/`Z`), orari, ultimo
  esito e contatore errori. Cifrati con AES-256-GCM (`CHIAVE_CIFRATURA`): i dati sanitari (codice fiscale, cifre
  della tessera, NRE) e il contesto (appuntamento o filtri, zone, date già notificate). Senza la chiave, che sta
  solo su Vercel, il database non basta a leggerli. La colonna `modalita` si aggiunge da sola ai database della
  prima versione (le righe esistenti sono `anticipa`);
- `bozze`: la procedura di `/cerca` in corso, cifrata; si cancella all'avvio, all'annullamento o, se abbandonata,
  dopo un'ora (al primo giro del cron);
- `stato`: riepilogo dell'ultimo giro del cron, per `/stato`.

Codice fiscale, cifre della tessera e NRE arrivano **solo** dai comandi del bot: mai variabili d'ambiente, mai nei log.
Se si cambia `CHIAVE_CIFRATURA` i controlli salvati non si leggono più: si rifà `/anticipa`.

## Come parla il sito

Tutte le operazioni sono `POST /prenotaonline/jsonBroker` con corpo `application/x-www-form-urlencoded`:

```
metadata={"destination":"<servizio>","method":"handle","argumentTypes":["java.lang.String"]}
jsonBusinessArg0=<argomento JSON, url-encoded, con & → &amp;>
```

Intestazioni: `X-Prenota-Online-Channel: WEB`, `X-Prenota-Online-Token` (da `pgpcitt_genera_token`; dopo
l'accesso diventa `token | codice fiscale | ultime 5 cifre della tessera`), `X-Prenota-Online-Info`
(`versione|sistema|versione sistema|browser`). Risposta: `{ uuid, result: "<JSON>", exception: {code} | null }`.

Prima del sito c'è la sala d'attesa Queue-it (`attesa.servizirl.it`): con poco traffico rimanda subito indietro
con i cookie di accesso; se la coda è attiva il giro si salta (`InCoda`).

### Il giro (provato il 24/11/2026)

Lo stesso percorso del pulsante "Sposta" del sito, fermandosi prima di scegliere una data:

1. `pgpcitt_genera_token`, `pgpcitt_ricerca_parametro` (versione del sito, separatore del token).
2. `pgpcitt_login_gp_prv` `{codiceFiscale, crs: ultime 5 cifre, dataScadenza: "", flagIncludiCrsNonAttive: "N"}`.
3. `pgpcitt_ricerca_ricetta` `{codiceFiscale, nre, iup/iurp/rur: null, periodo: {dal: null, al: null},
   flagFlussoPostoInCoda: "N", flagIncludiNonPrenotabili: "N", codicePrestazione: "", categoriaPrestazione: ""}`:
   restituisce la ricetta **e** i suoi appuntamenti (`appuntamenti.singoli[]`: `data` `AAAAMMGGhhmmss`,
   `unitaErogante.presidio`, `agenda`, `regimeErogazione`). **Blocca la ricetta elettronica**: vedi il passo 6.
4. `pgpcitt_ricerca_zona` `{}`: la zona della provincia del presidio (`codiceComune: "%"`). Si salva dopo il
   primo giro.
5. `pgpcitt_ricerca_disponibilita` con `{codiceFiscale, zona, ricetta, tipoPrestazione, presidi: [], aziende: [],
   recapiti, vincoliTemporali: {dal: AAAAMMGG000000, al, lunedi…domenica/mattina/pomeriggio: "S"}, regimeErogazione, …}`.
   La ricetta va mandata come la manda il sito: `emessaIl`/`scadenzaIl` come mezzanotte italiana in ISO,
   `prestazioniPrenotate` (le prestazioni in stato `03`), `appuntamentiUnificati: null`; altrimenti `ES0001`.
   Risposta: `singole[]` con `appuntamento` (data, presidio, agenda), `richiesta`, `migliore`, `primaDataProposta`.
   Può metterci più di 20 secondi (timeout 40).
6. `pgpcitt_sblocca_ricetta_elettronica` `{codiceFiscale, nre}`: **sempre**, anche dopo un errore, come fa il sito
   all'uscita dal flusso.

Mai chiamati dai giri: `pgpcitt_conferma_disponibilita` (solo dal pulsante, vedi "Prenotazione") e
`pgpcitt_annulla_appuntamento` (solo da `/disdici` dopo la conferma, vedi "Disdetta").

Lo sblocco funziona solo nella stessa sessione della ricerca della ricetta: chiamato da solo il sito risponde
`ERROR.UNHANDLED` (provato il 25/11/2026).

## Configurazione

### Variabili d'ambiente (Vercel → Settings → Environment Variables)

| Nome | Cosa |
|---|---|
| `TELEGRAM_BOT_TOKEN` | token del bot, da @BotFather |
| `TELEGRAM_UTENTI` | ID Telegram di chi può usare il bot, separati da virgola (da `/id`) |
| `TURSO_DATABASE_URL` | `libsql://…turso.io` |
| `TURSO_AUTH_TOKEN` | token del database, lettura e scrittura |
| `CHIAVE_CIFRATURA` | 32 byte casuali in base64: cifra i dati nel database |
| `CRON_SEGRETO` | segreto di `/api/controlla`, `/api/configura` e `/api/test-prenota`: `Authorization: Bearer …` o `?chiave=` |
| `PRENOTAZIONE_REALE` | facoltativa: `1` perché 📅 → ✅ prenoti e `/disdici` disdica davvero; altrimenti modalità prova |

Dopo aver cambiato una variabile serve un **nuovo deploy** (Deployments → ⋯ → Redeploy). Ogni push su `main`
fa il deploy in produzione da solo.

### Primo avvio

1. Deploy con tutte le variabili tranne `TELEGRAM_UTENTI`.
2. Apri `https://visit-alert.vercel.app/api/configura?chiave=<segreto>`: collega il webhook del bot (con un segreto
   che Telegram rimanda a ogni messaggio; messaggi e tocchi sui pulsanti), imposta il menu dei comandi e crea le
   tabelle. Deve rispondere `"ok": true`. Va riaperto dopo un deploy che cambia i comandi o i tipi di aggiornamento.
3. Scrivi `/id` al bot, metti il tuo ID in `TELEGRAM_UTENTI` e fai **Redeploy**.
4. Scrivi `/anticipa CODICEFISCALE CIFRE NRE` al bot.
5. Su cron-job.org (fuso orario Europe/Rome) due job verso `https://visit-alert.vercel.app/api/controlla`, metodo
   GET, intestazione `Authorization: Bearer <segreto>`, timeout massimo:
   - **giorno**: ogni 15 minuti (minuti 0, 15, 30, 45), ore 7–23;
   - **notte**: ogni ora (minuto 0), ore 0–6.

   `/api/controlla` risponde subito `202 {"avviato": true}` e fa il giro dopo (`waitUntil`, fino a 300 secondi):
   cron-job.org aspetta al massimo una trentina di secondi. Per vedere il riepilogo di un giro a mano:
   `/api/controlla?chiave=<segreto>&attendi=1`.

   Le agende cambiano soprattutto di giorno, quando gli ospedali lavorano e arrivano le disdette; di notte un giro
   all'ora basta e vuol dire meno richieste al sito e ricetta sbloccata più a lungo. `/stato` lo sa: di
   giorno il cron è in ritardo oltre 25 minuti e fermo oltre 60, di notte (fino alle 7:20) 75 e 130.

Prova del sito da Vercel, senza dati personali: `/api/test-prenota?chiave=<segreto>` deve rispondere
`"ok": true`. `"inCoda": true` vuol dire sala d'attesa attiva (riprovare); un errore in fase `apertura` con
HTTP 403 vuol dire che il firewall del sito blocca Vercel.

## Sviluppo

```
npm install
npm run typecheck
npm test        # sito, Telegram e database finti (SQLite in memoria)
npm run prova   # la prova di /api/test-prenota dal proprio PC
```

## Avvertenze

Le API usate sono interne e non documentate: la Regione può cambiarle senza preavviso. Il progetto è per uso
personale, con poche richieste e solo in lettura.
