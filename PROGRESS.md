# FinRet — Avanzamento del progetto

> File di avanzamento separato. Aggiornarlo a ogni passo (stato, decisioni, problemi aperti).
> Ultimo aggiornamento: **2026-12-01**

## Obiettivo

Convertire l'app Streamlit `oldCode/CPTMC/CPTMC-main` (simulatore Monte Carlo per la
pianificazione pensionistica) in un'app moderna per **Windows, Linux e Android**,
mantenendo inizialmente **le stesse funzionalità** con un'interfaccia nuova.

## Scelte tecniche

| Tema | Scelta | Motivo |
|---|---|---|
| Piattaforma | **PWA** (React 18 + TypeScript + Vite 5) | Un solo codice; installabile da browser su Android, Windows e Linux; funziona offline. In seguito impacchettabile come app nativa (vedi Fase 3). |
| Calcolo | Motore TypeScript in un **Web Worker** | L'interfaccia resta fluida; 10.000 simulazioni in ~150 ms (Python: diversi secondi). |
| Grafici | **ECharts 5** (import selettivi) | Copre tutti i grafici Plotly originali (istogrammi, scatter, heatmap, box plot, torta, barre), tema chiaro/scuro. |
| Stato | `useReducer` + `localStorage` | Sostituisce `st.session_state`; parametri e portafogli restano salvati tra una sessione e l'altra. |
| i18n | Dizionario IT/EN in `src/i18n` | Porting di `translations.py` + tutte le stringhe che erano inline nel codice Streamlit. |
| Test | Vitest | Test del motore (statistiche, RNG, tasse, simulazione). |

## Stato

### Fase 1 — Conversione con parità funzionale ✅ (completata)

- [x] Analisi del codice originale (STRM.py e moduli importati)
- [x] Struttura progetto (Vite + React + TS), build e type-check puliti
- [x] Configurazione: profili, caratteristiche asset, scenari di correlazione (`src/config/enhanced_config.json`, copia di quello originale)
- [x] Motore Monte Carlo indipendente (port di `simulation_engine.py`)
- [x] Motore con asset correlati (port di `correlation_engine.py`, Cholesky / riparazione matrice non PSD)
- [x] Motore fiscale a lotti (port di `tax_engine.py`)
- [x] Statistiche: percentili (stessa interpolazione di numpy), VaR/CVaR, CAGR, probabilità di perdita
- [x] Parametri generali, prelievo reale/nominale, aliquota capital gain, numero simulazioni
- [x] Correlazione: attivazione, scelta scenario, finestra "Impostazioni avanzate" (heatmap matrice, statistiche, spiegazione)
- [x] Portafoglio: profili, stesso portafoglio per le due fasi, editor asset (allocazione, TER, rendimento, volatilità, min/max), azzera/bilancia, stato allocazione, grafico a ciambella e riepilogo
- [x] Validazione input prima della simulazione
- [x] Risultati: metriche chiave, info prelievo, analisi prelievi, analisi fiscale, statistiche dettagliate (3 schede), grafici distribuzione/correlazione/confronto, analisi rischio VaR/CVaR, probabilità di perdita, messaggio finale
- [x] Disclaimer, footer, lingua IT/EN, tema chiaro/scuro/sistema
- [x] Layout responsive: desktop a due colonne; mobile con barra di navigazione in basso (Parametri / Portafoglio / Risultati)
- [x] PWA: manifest, service worker (offline), icone PNG/SVG
- [x] Test unitari del motore (10/10 verdi)
- [x] Verifica di parità con il motore Python originale (vedi sotto)
- [x] Verifica visiva su desktop e mobile (Edge headless), nessun errore in console

#### Verifica di parità (profilo Moderato, 40+25 anni, 6.000 €/anno, prelievo reale 12.000 €, 5.000 simulazioni)

| Metrica | Python originale | FinRet |
|---|---|---|
| Tasso di successo (indip.) | 78,1% | 78,3% |
| Mediana accumulo nominale | 1.068.144 € | 1.060.525 € |
| Mediana accumulo reale | 397.809 € | 394.972 € |
| Mediana valore finale | 515.566 € | 501.269 € |
| VaR 5% accumulo nominale | 612.517 € | 621.374 € |
| Tasso di successo (correlato) | 79,5% | 78,9% |

Le differenze sono nel rumore Monte Carlo (semi casuali diversi).

### Fase 2 — Revisione del modello ✅ (punti 1–3 risolti nel Passo 0 della Fase 4)

Anomalie del modello originale corrette nel Passo 0:

1. [x] **Doppio conteggio dell'inflazione in pensione.** Risolto: il portafoglio cresce con il rendimento *nominale* anche durante il pensionamento, e il valore finale è in euro nominali coerenti (deflazionato una sola volta nella vista "Valori finali reali").
2. [x] **Rendimento reale diverso tra i due motori**: risolto (entrambi i motori usano il rendimento nominale nel ciclo annuale).
3. [x] **"Efficacia prelievo"**: risolto (con prelievo reale, il prelievo netto annuo è deflazionato all'anno del prelievo per essere confrontato omogeneamente con l'importo desiderato in potere d'acquisto di oggi).
4. [ ] Analisi del rischio e probabilità di perdita calcolate sull'accumulo **nominale** contro il totale depositato (nominale): con orizzonti lunghi la probabilità di perdita è quasi sempre ~0%.

### Fase 3 — Pacchetti nativi ⏳

- [ ] Desktop Windows/Linux: wrapper **Tauri 2** (eseguibile leggero, .msi/.AppImage/.deb) — in alternativa Electron
- [ ] Android: wrapper **Capacitor** (APK/AAB) oppure TWA (Trusted Web Activity) partendo dalla PWA
- [ ] Hosting statico della PWA (GitHub Pages / Netlify) per installazione diretta da browser

### Fase 4 — Fiscalità multi-paese (Germania → Italia → Paesi Bassi) ✅ (completata)

Piano: [docs/piano-fiscalita-multipaese.md](docs/piano-fiscalita-multipaese.md) · Prompt AI: [docs/prompt-fiscalita-multipaese.md](docs/prompt-fiscalita-multipaese.md)

- [x] Decisioni dell'utente salvate in [NEXT_STEPS.md](NEXT_STEPS.md) (2026-10-29): nominale e reale entrambi attivi, prelievo netto, versamento totale con ripartizione automatica/manuale AVD, nuovi input personali
- [x] Confermata interpretazione "nominale/reale" e Teilfreistellung di default per asset
- [x] Passo 0 — Modello coerente in euro nominali + `taxLimitFactor` per l'indicizzazione opzionale dei limiti fiscali (risolve Fase 2, punti 1–3)
- [x] Passo 1 — Struttura `src/tax/`, regime `simplified` identico all'attuale, selettore paese, nuovi input personali e di ripartizione versamenti, stato salvato `finret.state.v2` con migrazione da `v1`
- [x] Passo 2 — Germania: deposito ordinario (Abgeltungsteuer, Soli/KiSt, Sparer-Pauschbetrag, Teilfreistellung, Vorabpauschale, gross-up)
- [x] Passo 3 — Germania: Altersvorsorgedepot 2027 (Zulage, Günstigerprüfung, decumulo con tariffa progressiva)
- [x] Passo 4 — Interfaccia e risultati fiscali per paese/contenitore (confronto AVD vs Deposito ordinario, Zulagen, Günstigerprüfung, avviso `verified: false`, traduzioni IT/EN)
- [x] Passo 5 — Italia (`src/tax/params/it.json`, `src/tax/it/index.ts`, imposta sostitutiva 26%, bollo 0,20% annuo, fondo pensione con deducibilità fino a 5.164,57 € e decumulo agevolato 15% → 9%)
- [x] Passo 6 — Paesi Bassi (`src/tax/params/nl.json`, `src/tax/nl/index.ts`, Box 3: tassazione annuale sul rendimento forfettario differenziato tra liquidità e investimenti, franchigia singolo/coppia, prelievi esenti in pensione)
- [x] Passo 7 — Chiusura: disclaimer fiscali multi-paese in UI (`App.tsx` / `translations.ts`), documentazione aggiornata (`README.md`, `PROGRESS.md`, `NEXT_STEPS.md`)

Attenzione: i parametri dell'Altersvorsorgedepot 2027 provengono dalle note dell'utente e vanno **verificati sul testo di legge definitivo** (`verified: false` finché non confermati).

### Fase 5 — Wizard e modalità manuale ✅

- [x] **Schermata iniziale a ogni avvio** con due scelte: **Wizard** (in evidenza, «Consigliato») e **Modalità manuale** (l'interfaccia completa esistente). Toccando il logo si torna alla schermata iniziale
- [x] Pulsante **«Wizard»** in evidenza nella barra in alto (desktop); su Android/mobile il Wizard è la **prima voce della barra di navigazione in basso** (Wizard · Parametri · Portafoglio · Risultati). Il Wizard parte precompilato con i parametri attuali
- [x] Domande, una per schermata: età, età della pensione, età fino a cui pianificare, capitale iniziale, investimento **mensile** (convertito in annuo), rendita **mensile** desiderata in euro di oggi (prelievo reale), paese fiscale, situazione fiscale (solo DE/IT/NL: stato familiare, figli, scaglione di reddito → aliquota marginale), propensione al rischio (profili Protettivo/Conservativo/Moderato/Aggressivo), riduzione del rischio in pensione (profilo un gradino più prudente)
- [x] Domande saltate quando non servono (versamento se già in pensione, situazione fiscale per il regime semplificato, riduzione del rischio con il profilo più prudente)
- [x] Riepilogo finale con «Modifica» per ogni risposta, poi **Avvia simulazione** oppure **Applica e modifica in modalità manuale**
- [x] Le impostazioni non chieste (inflazione, correlazioni, numero di simulazioni, opzioni fiscali avanzate) restano invariate; il portafoglio viene sostituito dal profilo scelto
- [x] Logica in `src/state/wizard.ts` (funzione pura `applyWizardAnswers`, azione `applyWizard` nel reducer), interfaccia in `src/components/Wizard.tsx` (`Wizard`, `HomeScreen`), traduzioni IT/EN, test in `src/state/wizard.test.ts`

Scaglioni usati per l'aliquota marginale (indicativi): Italia IRPEF 23% / 33% / 43% (fino a 28.000 €, 28.000–50.000 €, oltre 50.000 €); Germania ≈20% / 30% / 38% / 42% per reddito imponibile per persona.

### Idee per il futuro (non presenti nell'originale)

- Editor della matrice di correlazione personalizzata (esisteva nel codice originale ma non era collegato all'interfaccia)
- Esportazione risultati (CSV/PDF) e salvataggio di più scenari da confrontare
- Grafico a ventaglio dell'evoluzione del portafoglio anno per anno (percentili)
- Seme casuale impostabile per risultati riproducibili

## Differenze rispetto all'originale

**Bug corretti** (erano chiaramente errori, non scelte di modello):

- `calculate_total_deposited` riceveva l'inflazione già divisa per 100 e la divideva di nuovo → il totale depositato quasi non cresceva con l'inflazione. Ora è corretto (influisce su CAGR, moltiplicatore e probabilità di perdita).
- L'aliquota effettiva media non veniva mai mostrata (`hasattr(results, 'get_tax_analysis')` su un dict era sempre falso). Ora viene mostrata insieme alle tasse totali medie.
- Lo scenario di correlazione scelto nella barra laterale non arrivava al simulatore (veniva sempre usata la matrice di default). Ora lo scenario scelto viene usato davvero.
- Euristica `inflation_rate / 100 if inflation_rate > 1 else inflation_rate` rimossa (con inflazione < 1% trattava 0,5 come 50%).

**Non portato** (non usato dall'app originale o solo informativo):

- `risk_metrics.py` e `risk_ui_components` (non importati da `STRM.py`)
- Banner "Nuove funzionalità" in cima alla pagina
- Editor manuale della matrice di correlazione ed export/import JSON delle correlazioni (presenti nel codice ma non raggiungibili dall'interfaccia)

**Cambiamenti di interfaccia**:

- Parametri avanzati degli asset modificabili direttamente nel pannello espandibile (niente pulsante "Modifica parametri").
- Con portafogli separati, le due fasi sono in schede (Accumulo/Pensione) con indicatore di validità.
- Simulazione annullabile durante l'esecuzione.

## Struttura

```
FinRet/
├── PROGRESS.md            ← questo file
├── README.md
├── index.html
├── public/                manifest, service worker, icone
├── scripts/gen-icons.mjs  generatore icone PNG
├── src/
│   ├── config/            profili e scenari (enhanced_config.json)
│   ├── engine/            motore Monte Carlo, tasse base, statistiche, worker, test
│   ├── tax/               architettura fiscale plug-in (de, it, nl, params/*.json, grossUp, progressive)
│   ├── i18n/              traduzioni IT/EN
│   ├── state/             stato app (v2 con migrazione) + hook simulazione
│   ├── components/        pannelli, grafici, primitive UI
│   ├── App.tsx            shell dell'app
│   └── styles.css         design token chiaro/scuro e layout
└── oldCode/               app Streamlit originale (solo riferimento)
```

## Registro

- **2026-10-29** — Fase 1 completata: conversione completa a PWA React/TS, parità numerica verificata contro il motore Python, test verdi, verifica visiva desktop/mobile.
- **2026-10-29** — Creati il piano di lavoro e il prompt AI per la fiscalità multi-paese (Fase 4); nessun codice ancora modificato. Aggiunto `avvia-app.bat` per l'avvio rapido.
- **2026-10-29** — Fase 4, Passo 0 completato: motore interno coerente in euro nominali (risolti i punti 1, 2 e 3 della Fase 2), aggiunta funzione `taxLimitFactor` e opzioni `indexTaxLimitsToInflation` / `taxLimitsInflationRate` in `SimulationParams`, aggiunti test deterministici su decumulo e indicizzazione limiti.
- **2026-10-29** — Fase 4, Passo 1 completato: struttura plug-in `src/tax/` (`types.ts`, `registry.ts`, stub `de`, `it`, `nl`), regime `simplified` bit-a-bit identico a parità di seme, nuovi input in UI (`ParametersPanel.tsx`) e traduzioni IT/EN, persistenza `finret.state.v2` con migrazione da `v1`, 14/14 test verdi e build pulita.
- **2026-10-29** — Fase 4, Passo 2 completato: deposito ordinario Germania (`src/tax/params/de.json`, `src/tax/grossUp.ts`, `src/tax/de/brokerage.ts`, `src/tax/de/brokerage.test.ts`), Abgeltungsteuer + Soli + Kirchensteuer, Sparer-Pauschbetrag, Teilfreistellung ponderata ed esenzione ETC (Gold/Commodities) da Vorabpauschale, tracciamento cumulativo Vorabpauschale lorda e deduzione alla vendita, compensazione perdite, gross-up (proporzionale e FIFO), 20/20 test verdi (< 420 ms per 10.000 simulazioni).
- **2026-10-29** — Fase 4, Passo 3 completato: Germania Altersvorsorgedepot 2027 (`src/tax/common/progressive.ts`, `src/tax/de/guenstigerpruefung.ts`, `src/tax/de/altersvorsorgedepot.ts`, `src/tax/de/altersvorsorgedepot.test.ts`), accumulo esente da tasse con Zulage (50% fino a 360 € + 25% fino a 1.800 € + 300 € per figlio) e Günstigerprüfung, ripartizione automatica/manuale con tetto 6.840 €, decumulo con età minima 65, quota forfettaria ≤ 30% e tariffa progressiva § 32a EStG con inversione analitica $O(1)$ (`grossUpGermanIncomeTax`), 25/25 test verdi (~313 ms per 10.000 simulazioni con entrambi i contenitori attivi).
- **2026-10-29** — Fase 4, Passo 4 completato: interfaccia e risultati fiscali per paese/contenitore (`ParametersPanel.tsx`, `ResultsView.tsx`, `src/engine/types.ts`, `src/engine/simulation.ts`, `translations.ts`), tabella di confronto AVD vs Deposito ordinario (tasse medie, valore finale mediano e medio), riepilogo Zulagen e rimborsi extra Günstigerprüfung, avviso `verified: false` per i parametri 2027 in bozza, spiegazione fiscale dettagliata IT/EN ed esclusioni dichiarate.
- **2026-10-29** — Fase 4, Passo 5 completato: modulo fiscale Italia (`src/tax/params/it.json`, `src/tax/it/index.ts`, `src/tax/it/it.test.ts`), conto titoli ordinario (26% capital gain + bollo 0,20% annuo) e fondo pensione complementare D.Lgs. 252/2005 (deducibilità fino a 5.164,57 €/anno e tassazione agevolato decumulo 15% → 9%), attivato in UI e nei risultati (29/29 test verdi).
- **2026-10-29** — Fase 4, Passo 6 completato: modulo fiscale Paesi Bassi Box 3 (`src/tax/params/nl.json`, `src/tax/nl/index.ts`, `src/tax/nl/nl.test.ts`), tassazione annuale sul rendimento presunto differenziato per categoria di asset (`Cash` vs altri investimenti), franchigia `heffingsvrij vermogen` singolo/coppia indicizzabile, prelievi in pensione esenti da capital gain alla vendita, banner `verified: false` per la normativa Box 3 in evoluzione (34/34 test verdi).
- **2026-10-29** — Fase 4, Passo 7 completato (Fase 4 conclusa): aggiunti disclaimer fiscali multi-paese nella sezione Informazioni/Disclaimer (`App.tsx`, `translations.ts`), aggiornati `README.md`, `PROGRESS.md` e `NEXT_STEPS.md`.

- **2026-11-25** — Correzioni della review tedesca: successo basato sui prelievi effettivamente finanziati, media sul pensionamento completo, parametri ESt/Soli 2025–2026 e Basiszins 2026 verificati; AVD con deduzione corretta, requisiti e scadenza Zulagen, rimborso reinvestito, capitale agevolato/non agevolato distinto e piano di erogazione. Deposito con lotti FIFO per strumento, rendimenti separati, perdite riportabili, interessi/distribuzioni, ribilanciamenti tassati, Vorabpauschale nell'anno successivo, finanziamento delle imposte con vendite e Günstigerprüfung in pensione. Aggiunti 31 test di regressione e opzioni fiscali IT/EN. Il gross-up usa iterazione a punto fisso per rispettare gli arrotondamenti, mantenendo il benchmark del caso tedesco a un asset sotto 500 ms per 10.000 simulazioni.

Validazione della revisione: **85/85 test passati**, build TypeScript/Vite riuscita; benchmark tedesco a un asset **375 ms per 10.000 simulazioni** nell'ultima esecuzione. Verificati inoltre il rendering server di parametri e risultati IT, le nuove traduzioni e 1.000 simulazioni con il portafoglio predefinito (risultati finiti e non negativi).

- **2026-11-26** — Modalità guidata: schermata di scelta al primo avvio, procedura a domande con riepilogo modificabile, applicazione dei parametri e avvio diretto della simulazione; ritorno all'interfaccia completa per le modifiche. 120/120 test passati, build riuscita, percorso completo verificato in Edge headless su desktop e mobile senza errori in console.
- **2026-11-26** — Revisione su richiesta dell'utente: la procedura si chiama **Wizard** ed è la funzione principale. Schermata iniziale a ogni avvio (Wizard / Modalità manuale), pulsante «Wizard» in evidenza su desktop e prima voce della barra in basso su mobile; rimosso il flag `onboarded`. 120/120 test passati, build riuscita, verifica in Edge headless desktop e mobile senza errori in console.
- **2026-11-26** — Risultati senza medie: ovunque la media tra scenari è sostituita dalla **mediana (50° percentile)** (tabelle percentili, metriche di rischio e grafico VaR/CVaR, confronto fasi, prelievo effettivo, anni scoperti, tasse e aliquota effettiva, Zulagen e beneficio da deduzione, confronto contenitori, valore in caso di perdita). Il motore calcola anche le mediane per contenitore (`*TaxesMedian`, `stateSubsidiesMedian`, `extraTaxRefundsMedian`); le medie restano solo per i test contabili. Resta la definizione standard del CVaR (media del 5% peggiore). Valori negativi: il motore non scende mai sotto 0 (verificato in tutti i regimi, nuovo test `portfolio floor`); il segno meno veniva dal **CAGR dei valori finali**, calcolato sul totale versato ignorando i prelievi della pensione: rimosso dalle tabelle dei valori finali insieme a «CAGR totale»; il moltiplicatore ora è al pensionamento. «Impatto inflazione» calcolato come rapporto reale/nominale (identico in ogni scenario). 121/121 test passati.
- **2026-11-26** — Italia sistemata. (1) Il fondo pensione non resta più bloccato: l'interruttore «requisiti maturati» (spento di default, quindi il capitale non veniva mai erogato) è sostituito da `itPensionAccessAge` (età di accesso, default 67 = pensione di vecchiaia; più bassa con pensione anticipata o RITA). Il fondo eroga dal raggiungimento di quell'età, mai prima del pensionamento, con almeno 5 anni di partecipazione; tra pensionamento e accesso i prelievi vengono dal solo conto titoli (avviso nel pannello e nel Wizard). (2) Il risparmio IRPEF della deduzione viene reinvestito ogni anno nel conto titoli, come il rimborso AVD tedesco (`pensionFund.taxRefund.reinvestInBrokerage` in `it.json`); prima era solo mostrato e andava perso. (3) Il Wizard chiede per l'Italia se usare il fondo pensione (sì = ripartizione automatica fino al limite deducibile, no = tutto nel conto titoli). Scenario di verifica (43 anni, pensione a 65, 7.200 €/anno, 12.000 € reali): successo da 6% a 15% con fondo, aliquota effettiva mediana da 64,9% a ~20%, nessun capitale residuo nel fondo. 124/124 test passati.
- **2026-11-26** — Germania, decumulo AVD rivisto sulle regole fornite dall'utente. Già corretti: Teilkapitalisierung fino al 30%, piano fino ad almeno 85 anni (estendibile) senza Restverrentung con residuo liquidato a scadenza, capitale investito, ricalcolo ogni 3 anni, rate annuali (accorpamento delle 12 mensili). Corretto: la rata del piano era sempre il minimo legale (80% del capitale / anni residui) e lasciava una maxi-liquidazione finale; ora è il 100% (`payoutPlanShare`), con l'80% come pavimento. Aggiunti: **rendita vitalizia (Leibrente)** selezionabile (`dePayoutMode`), importo nominale fisso pagato fino alla fine del piano con Rentenfaktor modificabile (`deAnnuityMonthlyPer10k`, default indicativo 30 €/mese ogni 10.000 €, `verified: false`), capitale convertito che esce dal deposito, parte agevolata tassata per intero e parte non agevolata sull'Ertragsanteil (§ 22 EStG); il motore non interrompe il piano a portafoglio vuoto finché la rendita paga (`hasLifetimeIncome`). **Kleinbetragsrente**: sotto 59 €/mese (valore dalle note dell'utente, `verified: false`) il capitale è liquidato tutto subito. Pannello parametri e Wizard (Germania) con la scelta piano/rendita. Non modellati: variante 80% fissa + 20% variabile, Rentengarantiezeit. 130/130 test passati.
- **2026-11-26** — Rentenfaktor mostrato nella notazione usuale **RF** (RF20…RF40, es. RF30 = 30 € di rendita mensile ogni 10.000 €) con un menu a tendina al posto del campo «€/mese ogni 10.000 €»; un valore salvato fuori lista (es. RF27,5) resta selezionabile. Il parametro interno resta `deAnnuityMonthlyPer10k`. 131/131 test passati.
- **2026-11-26** — **Prelievo massimo sostenibile**: nuova scheda nei risultati con la rendita mensile più alta che, costante (stessa base del prelievo: potere d'acquisto di oggi o nominale; netta nei regimi per paese, lorda nel semplificato), porta il capitale a zero esattamente alla fine del piano, al 5°, 10° e 50° percentile della rendita massima per scenario. Il p-esimo percentile è il prelievo con tasso di successo 1 − p: `src/engine/sustainable.ts` lo cerca per bisezione interpolata su 1.000 scenari con seme fisso (precisione 1%, min 120 €/anno), in un worker separato (`sustainableWorker.ts`, `useSustainable.ts`) avviato dopo la simulazione principale, con barra di avanzamento (0,3–2,8 s). Il motore ora consuma i numeri casuali anche per gli anni saltati da un piano esaurito (stessi mercati per scenario a ogni prelievo) e ha una modalità `lite` senza traiettorie. Pulsante «Usa come prelievo e ricalcola» e confronto con il prelievo attuale. 135/135 test passati (incluso il caso deterministico uguale alla formula della rendita).
- **2026-11-26** — **AVD in rendita: capitale residuo a zero**: verificato che con la Leibrente il capitale convertito esce dal deposito e a fine piano l'AVD vale 0 (anche con prelievo del 30%, mercati volatili, rendita iniziata prima della pensione). Corretto un residuo di arrotondamento (~1e-11 €) che restava dopo il prelievo del 30% e continuava a capitalizzare: un prelievo pari a tutto il capitale ora svuota il deposito esattamente. Nuovo test di regressione; 136/136 test passati. Caso limite noto: se il piano finisce prima dell'età di inizio erogazione, il capitale non è ancora convertito e resta nel valore finale.
- **2026-12-01** — **Verifica e correzione della fiscalità italiana (L. 199/2025 e D.Lgs. 252/2005)**: (1) separate le modalità di decumulo del fondo pensione tra **rendita a durata definita** sulla vita attesa residua ISTAT arrotondata per difetto (Delibera COVIP 25/06/2026, aliquota **15% → 9%**, -0,30%/anno oltre il 15°) ed **erogazione frazionata libera** ≥ 5 anni (aliquota **20% → 15%**, -0,25%/anno oltre il 15°), con opzione di **capitale iniziale fino al 60%** (tassato 15% → 9%); (2) l'anzianità di partecipazione continua a maturare anche negli anni tra pensionamento anticipato ed età di accesso e durante l'erogazione rateale; (3) preservati i contributi non dedotti residui su prelievi parziali in presenza di perdite cumulate; (4) `Gold` e `Commodities` impostati di default come ETC/titoli (`security`, compensano le minusvalenze nello zainetto fiscale); (5) inclusa `governmentShare` nella chiave delle posizioni per tassare al 26% il passaggio tra fondi con diversa quota white-list e introdotto ribilanciamento fiscalmente efficiente tramite versamenti e prelievi, oltre a buffer tipizzati senza allocazioni nel ciclo Monte Carlo (~540 ms per 10.000 simulazioni multi-asset); (6) separato il versamento manuale italiano (`5.300 €` di default anziché i `1.800 €` dell'AVD tedesco), aggiornati Pannello Parametri, Portafoglio, Risultati (`it_tax_exclusions`), Wizard e traduzioni IT/EN. Nuova suite `src/tax/it/audit.test.ts`; **147/147 test passati** e build pulita.
- **2026-12-01** — **Confronto tra Asset Allocation (`Confronto`)**: nuova scheda dedicata nella navigazione desktop e mobile (`src/components/ComparisonPanel.tsx`, `src/engine/comparison.ts`, `src/engine/comparisonWorker.ts`, `src/state/useComparison.ts`). Consente di confrontare fino a 8 allocazioni in parallelo — il portafoglio attuale (anche bifase accumulo → pensione), i profili predefiniti (con opzione di riduzione automatica del rischio in pensione) e allocazioni personalizzate salvate dall'utente in `localStorage` (`savedPortfolios` in `src/state/store.ts`, salvabili anche direttamente da `Portafoglio`). Tutte le allocazioni vengono allineate sullo stesso universo ordinato di asset ed eseguite con lo stesso seme casuale (*Common Random Numbers*), così ogni portafoglio affronta identici rendimenti di mercato anno per anno e scenario per scenario. Include: tabella comparativa con evidenziazione dei migliori valori (tasso di successo, rendita sostenibile al 90% e 50%, mediana accumulo/finale, CAGR, CVaR 5%, tasse mediane e pulsante «Usa»), grafico multi-linea delle traiettorie (10°, 50°, 90° percentile in valori reali o nominali), frontiera scatter Rischio (CVaR 5%) vs Patrimonio mediano e istogrammi affiancati 10°/50°/90°. Test in `src/engine/comparison.test.ts`; **151/151 test passati** e build pulita.
- **2026-12-01** — **Tutte le 10 allocazioni predefinite nel Wizard + 100% Azionario / 100% Obbligazionario**: aggiunti in `src/config/enhanced_config.json` i profili `AllBonds` (**100% Obbligazionario**, TER 0,10%) e `AllStocks` (**100% Azionario**, TER 0,20%), disponibili in Portafoglio, Confronto e Wizard; il Wizard ora propone tutte e 10 le allocazioni predefinite su griglia a due colonne con riduzione del rischio centralizzata (`DERISK_PROFILE` / `deriskProfileFor` in `src/config/index.ts`, es. `AllStocks → Aggressivo`, `Crescita Dinamica → Rendita Dinamica`) e salto automatico dello step di riduzione per `100% Obbligazionario` e `Protettivo`. **152/152 test passati** e build pulita.
