# Ipotesi per asset class e dati storici

I valori predefiniti sono **ipotesi prudenti di pianificazione**, espresse in
EUR nominali prima di TER e imposte. Le medie non sono la media automatica degli
ultimi anni. Rendimenti storici e previsioni degli analisti servono a scegliere
ipotesi plausibili; non garantiscono i risultati futuri.

| Asset e riferimento | Media annua aritmetica | Volatilità annua | Limiti annui del modello |
|---|---:|---:|---:|
| Azioni: MSCI World Net EUR, mercati sviluppati | 7,0% | 16,0% | −50% / +50% |
| Bond: Bloomberg Euro Aggregate, investment grade | 3,2% | 6,3% | −25% / +20% |
| Oro: prezzo spot in EUR | 5,0% | 16,0% | −40% / +65% |
| Immobiliare europeo quotato: FTSE EPRA/Nareit Developed Europe | 4,5% | 23,0% | −60% / +55% |
| Materie prime: S&P GSCI Total Return in EUR | 2,5% | 24,0% | −60% / +60% |
| Liquidità: tassi overnight EUR | 1,5% | 1,5% | −1% / +6% |

La media è aritmetica: il rendimento annuo **composto** tipico su 20 anni è
inferiore per effetto della volatilità. Nel modello, prima dei costi, il CAGR di
lungo periodo è circa 5,8% per l'azionario con una media del 7% e circa −0,5%
per le materie prime con una media del 2,5% e una volatilità del 24%.
I limiti si applicano ai rendimenti dei singoli anni. Per la verifica di dicembre
2026 è stato lasciato più margine sotto gli anni peggiori osservati per azioni,
obbligazioni, immobiliare quotato e materie prime. Il motore tronca i rendimenti
a queste soglie. Il drawdown cumulato può superare la perdita di un singolo anno.

## Ragioni delle ipotesi

Le stime di J.P. Morgan per i confronti qui sotto provengono dalla matrice in
EUR su un orizzonte di 10–15 anni. I rendimenti citati sono aritmetici. [J.P. Morgan, LTCMA 2027, p. 70](https://am.jpmorgan.com/content/dam/jpm-am-aem/global/en/insights/portfolio-insights/ltcma/noindex/ltcma-2027-report.pdf#page=70)

- **Azioni.** MSCI World copre i mercati sviluppati. La scheda Net EUR al 30 novembre 2026 riporta un CAGR del 6,64% da fine 2000 e una volatilità decennale del 13,40% annualizzata da dati mensili. J.P. Morgan stima l'8,15% aritmetico e il 15,91% di volatilità per l'azionario sviluppato in EUR. Il modello usa 7% e 16%. La serie lorda in euro di Dimensional comprende il +46,8% del 1999 e il −37,2% del 2008. [MSCI World Net EUR](https://www.msci.com/documents/10199/255599/msci-world-index-eur-net.pdf) · [Dimensional, Matrix Book, p. 10](https://www.vuvb.nl/wp-content/uploads/matrix_book_eur_20151.pdf#page=7)
- **Obbligazioni.** Bloomberg Euro Aggregate include governativi, assimilati, societari e cartolarizzati investment grade denominati in euro. La media del campione 2008–2024 è 2,84% e la volatilità dei rendimenti annui è 6,35%. J.P. Morgan stima il 4,40% e il 4,64% di volatilità. I default 3,2% e 6,3% combinano una media più prudente con un rischio vicino allo storico. Il minimo di −25% lascia margine rispetto al −17,2% del 2022. [Bloomberg Euro Aggregate](https://data.bloomberglp.com/professional/sites/27/Euro-Aggregate-Index.pdf) · [BlackRock, performance annuali del benchmark](https://www.ishares.com/gls-download/literature/kiid/ucits_kiid-ishares-euro-aggregate-bond-index-x2-eur-gb-lu0826455353-en.pdf#page=2)
- **Oro.** J.P. Morgan stima il 6,21% aritmetico in EUR con volatilità del 16,15%. Il modello usa 5% e 16%. L'intervallo comprende il −30,74% del 2013 nella serie comune e il +47,6% in EUR riportato dal World Gold Council per il 2025. [World Gold Council, rendimenti 2025, tabella 1](https://www.gold.org/goldhub/research/gold-market-commentary-december-2025)
- **Immobiliare quotato europeo.** Il FTSE EPRA Nareit Developed Europe comprende REIT e altre società immobiliari quotate, anche nel Regno Unito e in Svizzera. Il 23% di volatilità si confronta con il 23,34% dei rendimenti annui 2008–2024 e con il 22,5% annualizzato su cinque anni nella scheda FTSE di ottobre 2026. La media del 4,5% è prudente rispetto al 5,21% del campione. Il minimo del −60% lascia margine rispetto al −48,59% del 2008. [FTSE Russell, scheda ottobre 2026](https://research.ftserussell.com/Analytics/FactSheets/temp/c8910bc2-e7c1-4830-b683-bedd6c544990.pdf#page=1) · [FTSE Russell, rendimenti storici](https://research.ftserussell.com/products/downloads/FTSE-EPRA-NAREIT-Developed-Europe.pdf#page=1)
- **Materie prime.** Il GSCI Total Return include futures e rendimento del collaterale. S&P misura il 20,31% di volatilità decennale in USD. Il 24% del modello è vicino al 24,20% osservato nel campione annuo in EUR, che comprende il −43,40% del 2008 e il +52,06% del 2021. La media aritmetica scelta è 2,5%, fra lo 0,70% del campione EUR e il 5,55% stimato da J.P. Morgan per il proprio paniere di materie prime in EUR. [S&P Dow Jones Indices, confronto fra indici di materie prime](https://www.spglobal.com/spdji/en/documents/research/research-why-djci.pdf#page=9)
- **Liquidità.** Il proxy overnight EUR ha avuto volatilità annua dell'1,51% nel campione comune, con valori da −0,49% a +4,00%. State Street stima una media aritmetica del 2,4% per l'indice EUR Cash su oltre dieci anni. Il modello usa 1,5% di media e 1,5% di volatilità, riflettendo anche i cicli di tassi bassi osservati. [BCE, €STR](https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_short-term_rate/html/eurostr_overview.en.html) · [State Street, previsioni Q4 2026](https://www.ssga.com/de/en_gb/institutional/insights/long-term-asset-class-forecasts-q4-2026)

## Serie comuni e correlazioni

La matrice delle correlazioni predefinita usa i **17 rendimenti annui 2008–2024**
nel dataset locale [historical_returns.json](../src/config/historical_returns.json).
La finestra comune è più breve degli studi sulle medie: è il periodo per cui
abbiamo trovato serie annuali comparabili delle sei classi, includendo il 2008
e il 2022. Le correlazioni sono stime incerte su un campione piccolo; gli altri
scenari di correlazione sono ipotetici. I due asset personali usano zero come
segnaposto. Il taglio dei rendimenti modifica leggermente le correlazioni effettive.

Le serie sono ricostruite così:

- MSCI World Net EUR 2012–2024 dalla scheda MSCI; 2008–2011 dai [rendimenti MSCI Net USD pubblicati da Investing in the Web](https://investingintheweb.com/blog/msci-world-index-historical-data/) convertiti in EUR al cambio BCE di fine anno.
- Bloomberg Euro Aggregate 2008–2023 dalla [tabella annuale](https://www.mejudice.nl/docs/default-source/download/bijlage-16f68dc800cab62c08a14ff000058593c.pdfcc3be7c_0), 2024 dal benchmark nella [scheda BlackRock](https://www.ishares.com/uk/professional/en/literature/kiid/ucits_kiid-ishares-euro-aggregate-bond-index-a2-eur-gb-lu0836513423-en.pdf?siteEntryPassthrough=true&switchLocale=y). La tabella è una fonte secondaria; i valori sono arrotondati.
- FTSE Developed Europe: 2008–2014 total return **gross** dal prospetto FTSE citato sopra, 2015–2024 total return **net** dalla scheda DWS. Le convenzioni fiscali sui dividendi differiscono: la concatenazione è un'approssimazione per le correlazioni, non una serie omogenea di performance netta.
- Oro dalla [serie NYU](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histretSP.html), in USD; GSCI dalle fonti JPMorgan, ETF Report e MarketScreener indicate nel JSON. USD convertiti usando il [cambio BCE annuale di fine anno](https://data-api.ecb.europa.eu/service/data/EXR/A.USD.EUR.SP00.E?startPeriod=2004&endPeriod=2024&format=csvdata): `rEUR = (1+rUSD) × FX_precedente / FX_corrente − 1`.
- Cash: [EONIA](https://data-api.ecb.europa.eu/service/data/EON/D.EONIA_TO.RATE?startPeriod=2004-12-30&endPeriod=2021-12-31&format=csvdata) fino al 2021 e [ESTR](https://data-api.ecb.europa.eu/service/data/EST/B.EU000A2X2A25.WT?startPeriod=2022-01-01&endPeriod=2024-12-31&format=csvdata) dal 2022, capitalizzazione giornaliera ACT/360, ultimo tasso nei festivi.

Le serie azionarie e immobiliari **net** includono dividendi dopo la ritenuta
convenzionale dell'indice, ma prima del TER del fondo e delle imposte personali.
Il TER applicativo viene sottratto una sola volta; non è stato modificato.

## Modello, migrazione e verifica

Il motore usa una normale censurata, non un bootstrap degli anni effettivi.
`fitCensoredNormal` adatta la normale sottostante affinché media e volatilità
immesse siano rispettate dopo il taglio ai limiti. I rendimenti assumono anni
indipendenti nel tempo; non riproducono interamente code, asimmetria o regimi
storici. Combinazioni personalizzate impossibili con quei limiti mantengono il
precedente comportamento di taglio e possono non rispettare i momenti indicati.

Gli stati salvati che coincidono con i precedenti default vengono migrati ai
nuovi valori, preservando TER e allocazioni. Gli asset personalizzati e la scelta
sulle correlazioni restano invariati. **Carica profilo** applica i nuovi default
ma ricarica anche le allocazioni e i TER del profilo selezionato.

`npm run calibration:check` controlla la coerenza tra ipotesi in
`src/config/planning_assumptions.json`, serie e configurazione, e lancia i test
dedicati. `node scripts/calibrate-assets.mjs` rigenera la configurazione senza
modificare TER e allocazioni. La suite verifica per ogni classe 1.000 rendimenti
annui e 1.000 traiettorie ventennali, oltre a correlazioni, conversioni e
migrazione. Per evitare contesa nel test di prestazione da 500 ms, i file di test
sono eseguiti in sequenza.
