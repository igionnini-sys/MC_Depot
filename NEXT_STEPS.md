# Prossimi passi — da dove riprendere

Ultimo aggiornamento: **2026-11-25**. Stato: **Fasi 1, 2 (punti 1–3) e 4 (Passi 0–7) completate** (Germania, Italia e Paesi Bassi completi in motore, UI, test e documentazione).

Documenti: [PROGRESS.md](PROGRESS.md) · [docs/piano-fiscalita-multipaese.md](docs/piano-fiscalita-multipaese.md) · [docs/prompt-fiscalita-multipaese.md](docs/prompt-fiscalita-multipaese.md)

## Decisioni prese dall'utente (2026-10-29)

1. **Nominale vs reale: restano attive entrambe le possibilità.** Non tutto in nominale: nel tempo i limiti fissi (franchigie, tetti, scaglioni) possono cambiare in relazione all'inflazione.
   - *Confermato e implementato nel Passo 0:* il motore calcola internamente in modo coerente in euro nominali (evitando il doppio conteggio dell'inflazione), mentre i **limiti fiscali** hanno l'opzione "fissi nominali" oppure "indicizzati all'inflazione" (`indexTaxLimitsToInflation`, `taxLimitsInflationRate`, funzione `taxLimitFactor`). I risultati si possono vedere in euro nominali o in potere d'acquisto di oggi.
2. **Prelievo: si indica il netto desiderato**; il motore calcola il lordo (gross-up).
3. **Versamenti: l'utente indica il versamento totale annuo**, con due modalità:
   - **Automatico:** priorità all'Altersvorsorgedepot fino alla soglia (tetto da file parametri, 6.840 € da verificare); l'eccedenza va nel deposito ordinario.
   - **Manuale:** l'utente decide quanto allocare a AVD e quanto al deposito ordinario (con controllo del tetto).
4. **Aggiungere gli input mancanti:** età attuale, anno di partenza, singolo/coppia, Kirchensteuer (nessuna/8%/9%), numero di figli; più (dal piano §2.4) altri redditi in pensione e aliquota marginale in accumulo per la Günstigerprüfung.

## Da dove ripartire (ordine)

1. [x] **Confermare l'interpretazione del punto 1** — confermata.
2. [x] **Passo 0** — motore coerente (nominale interno) + opzione di indicizzazione dei limiti fiscali; aggiornati i test e `PROGRESS.md` (risolve Fase 2, punti 1–3).
3. [x] **Passo 1** — struttura `src/tax/`, regime `simplified` identico all'attuale, selettore paese, nuovi input (decisione 4) e modalità versamento (decisione 3), stato salvato v2 con migrazione.
4. [x] **Passo 2** — Germania: deposito ordinario (`src/tax/params/de.json`, `src/tax/grossUp.ts`, `src/tax/de/brokerage.ts`, 20/20 test verdi).
5. [x] **Passo 3** — Germania: Altersvorsorgedepot 2027 (`src/tax/common/progressive.ts`, `src/tax/de/guenstigerpruefung.ts`, `src/tax/de/altersvorsorgedepot.ts`, 25/25 test verdi).
6. [x] **Passo 4** — Interfaccia e risultati (`ParametersPanel.tsx`, `ResultsView.tsx`, `translations.ts`, dettaglio per contenitore AVD vs Deposito ordinario, Zulage e avviso `verified: false`).
7. [x] **Passo 5** — Italia (`src/tax/params/it.json`, `src/tax/it/index.ts`, `src/tax/it/it.test.ts`, 29/29 test verdi).
8. [x] **Passo 6** — Paesi Bassi (`src/tax/params/nl.json`, `src/tax/nl/index.ts`, `src/tax/nl/nl.test.ts`, 34/34 test verdi).
9. [x] **Passo 7** — Chiusura: disclaimer fiscali multi-paese nella sezione Informazioni/Disclaimer, aggiornamento di `README.md`, `PROGRESS.md` e `NEXT_STEPS.md`.

## Dopo la revisione del 25 novembre 2026

Le correzioni principali della review sono implementate e coperte da test in `src/tax/de/audit.test.ts`. Le decisioni del 29 ottobre riportate sopra restano il registro storico; parametri in bozza e inversione analitica descritti in quel registro sono superati da questa revisione.

Restano estensioni dichiarate del modello:
- calcolo completo della dichiarazione in accumulo al posto dell'approssimazione all'aliquota marginale;
- diritto indiretto del coniuge, più contratti e Riester preesistente;
- deduzioni individuali Kirchensteuer, franchigie figli nella base Soli e crediti per ritenute estere;
- operazioni con date giornaliere, migrazione fiscale e successioni;
- aggiornamenti normativi annuali futuri (Basiszins e tariffe sono proiezioni dopo gli anni verificati).

Gli strumenti richiedono una classificazione fiscale corretta, selezionabile nei parametri avanzati degli asset. Il patrimonio finale conserva le imposte latenti e la Vorabpauschale non ancora fiscalmente percepita: non equivale al netto di una liquidazione completa.
