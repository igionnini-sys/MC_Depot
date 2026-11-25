# AS_FInance

Simulatore Monte Carlo per la pianificazione pensionistica con fiscalità multi-paese, realizzato come Progressive Web App (Windows, Linux, Android). Evoluzione dell'app Streamlit originale in `oldCode/`.

Lo stato completo dei lavori e le scelte architetturali sono documentati in [PROGRESS.md](PROGRESS.md) e [NEXT_STEPS.md](NEXT_STEPS.md).

## Caratteristiche principali

- **Motore Monte Carlo veloce (Web Worker)**: 10.000 simulazioni nel caso tedesco a un asset in ~400 ms, con asset indipendenti o correlati (fattorizzazione Cholesky / riparazione automatica PSD).
- **Modello coerente in euro nominali e potere d'acquisto reale**: versamenti e prelievi reali/nominali, più opzione per indicizzare all'inflazione i limiti fiscali fissi (`indexTaxLimitsToInflation`).
- **Architettura fiscale plug-in (`src/tax/`)** con parametri normativi datati in JSON (`src/tax/params/*.json`):
  - **Semplificato (`simplified`)**: aliquota unica sul capital gain con contabilità a lotti (parità bit-a-bit con il motore storico).
  - **Germania (`de`)**: FIFO per strumento, ribilanciamenti tassati, distribuzioni/interessi annuali, perdite riportabili e confronto con la tassazione progressiva in pensione. Vorabpauschale per singolo fondo, proporzione mensile sugli acquisti e tassazione a gennaio successivo. *Altersvorsorgedepot* 2027 con contributi agevolati/non agevolati separati, Zulagen, rimborsi reinvestiti e piano di erogazione fino ad almeno 85 anni; tariffa progressiva datata con arrotondamenti e Soli.
  - **Italia (`it`)**: Conto titoli in regime amministrato (imposta sostitutiva 26% sulle plusvalenze, compensazione minusvalenze, imposta di bollo 0,20% annuo) + Fondo Pensione Complementare D.Lgs. 252/2005 (deducibilità IRPEF fino a 5.164,57 €/anno e tassazione agevolata in decumulo dal 15% al 9%).
  - **Paesi Bassi (`nl`)**: *Box 3* (*Overbruggingswet box 3*, franchigia *heffingsvrij vermogen* singolo/coppia, rendimenti forfettari differenziati tra liquidità `Cash` e altri investimenti, aliquota 36% annua, prelievi esenti da capital gain alla vendita).
- **Bilingue (IT/EN)**, tema chiaro/scuro/sistema e funzionamento offline (PWA).

## Fiscalità tedesca: revisione del 25 novembre 2026

Il successo richiede il finanziamento di tutti i prelievi previsti. Capitale AVD ancora bloccato non copre la spesa; l'esaurimento esatto all'ultimo prelievo è ammesso. Il prelievo netto medio comprende tutti gli anni previsti, anche quelli senza erogazioni.

Le tabelle ESt e Soli disponibili coprono il 2025 e il 2026; per gli anni successivi la tariffa 2026 è una proiezione costante. Il Basiszins ufficiale 2026 è 3,20%; lo stesso valore è assunto per gli anni futuri, con `verified: false`. L'indicizzazione delle soglie resta uno scenario ipotetico. Gli anni di partenza tedeschi anteriori al 2025 sono rifiutati.

L'AVD rappresenta un contratto per un beneficiario diretto. Versamento massimo 6.840 €/anno; base agevolata fino a 1.800 € più Zulagen. Requisito minimo delle Zulagen: 120 €/anno; Kinderzulage proporzionale fino a 300 €, con anni residui impostabili per ogni figlio. La stima della Günstigerprüfung in accumulo resta all'aliquota marginale indicata. Il rimborso aggiuntivo è reinvestito e non viene contato come versamento dell'investitore.

Il piano AVD usa rate annuali ricalcolate ogni tre anni sull'80% del capitale residuo e un saldo finale alla scadenza; l'eventuale capitale una tantum fino al 30% è erogato una sola volta. Il netto superiore alla spesa richiesta viene reinvestito nel deposito ordinario. Il modello permette l'eccezione di avvio anticipato soltanto indicando il diritto alla pensione legale.

Negli asset avanzati si sceglie la struttura fiscale: fondi azionari, misti, obbligazionari/monetari, immobiliari, liquidità bancaria, ETC ordinari o oro qualificato con consegna. Le distribuzioni sono comprese nel rendimento totale. La liquidità produce interessi annuali; i default di categoria sono assunzioni da controllare rispetto allo strumento posseduto.

Convenzioni: rendimento annuale, ribilanciamento a gennaio, distribuzioni e nuovi versamenti a dicembre. La Vorabpauschale maturata nell'ultimo anno resta un provento dell'anno successivo; il patrimonio finale non è un valore di liquidazione al netto di tutte le imposte future. I periodi di possesso dell'oro sono approssimati al mese e l'aliquota sui realizzi brevi in accumulo usa l'input marginale. Esclusi diritto indiretto del coniuge, più contratti, ritenute estere, sanità/contributi sociali, deduzioni/massimali individuali Kirchensteuer, franchigie figli ai fini Soli, trasferimenti di residenza, vecchi contratti Riester e successioni.

Fonti: [riforma promulgata](https://dip.bundestag.de/vorgang/id/329543), [testo approvato](https://dserver.bundestag.de/brd/2026/0206-26.pdf), [EStG §32a](https://www.gesetze-im-internet.de/estg/__32a.html), [EStG §22](https://www.gesetze-im-internet.de/estg/__22.html), [InvStG §18](https://www.gesetze-im-internet.de/invstg_2018/__18.html), [BMF Basiszins 2026](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Investmentsteuer/2026-01-13-basiszins-berechnung-vorabpauschale.pdf).

## Calibrazione delle asset class

I default delle asset class sono ipotesi prudenti in EUR per un investitore europeo,
confrontate con dati storici di lungo periodo e ricerche, e verificate su 1.000
simulazioni. Media aritmetica, volatilità annua e CAGR sono distinti; i TER sono invariati.
Fonti, limiti e istruzioni di verifica: [calibrazione storica](docs/calibrazione-asset.md).

## Requisiti

Node.js 22 o superiore (richiesto da Capacitor 8).

## Comandi

Su Linux/macOS puoi usare direttamente lo script `./avvia-app.sh` (che carica automaticamente `nvm` se presente):

```bash
./avvia-app.sh          # avvia il server di sviluppo (http://localhost:5173)
./avvia-app.sh test     # esegue la suite di test Vitest
./avvia-app.sh build    # esegue type-check TypeScript e build di produzione in dist/
./avvia-app.sh preview  # serve la build di produzione (PWA con service worker)
```

Oppure con `npm`:

```bash
npm install        # dipendenze
npm run dev        # sviluppo su http://localhost:5173
npm test           # test del motore di simulazione e dei moduli fiscali
npm run build      # build di produzione in dist/
npm run preview    # serve la build (PWA con service worker attivo)
npm run icons      # rigenera le icone PNG da scripts/gen-icons.mjs
```

Su Windows è disponibile `avvia-app.bat`.

## Installazione come app

Pubblica `dist/` su un hosting HTTPS statico (o usa `npm run preview` in locale), apri la pagina con Chrome/Edge e scegli **Installa app** (desktop) o **Aggiungi a schermata Home** (Android). L'app funziona anche offline.

Per il progetto Android e la preparazione a Google Play, vedi [Android e Google Play](docs/android-play-store.md).

> **Disclaimer**: Strumento educativo di pianificazione. Le norme AVD verificate seguono la riforma promulgata nel 2026; i parametri degli anni futuri e le ipotesi sullo strumento restano proiezioni. I limiti del modello tedesco sono dichiarati nella sezione dedicata.
