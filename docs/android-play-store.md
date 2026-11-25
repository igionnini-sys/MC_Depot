# Android e Google Play

La versione Android di **AS_FInance** include un progetto
Capacitor 8 in `android/`. Le risorse web
sono incluse nell'app; la PWA continua a usare il proprio service worker nel
browser, mentre nella versione nativa la registrazione è disattivata. Gli
input sono conservati nel localStorage della WebView sul dispositivo: sono
separati da quelli della PWA installata nel browser. Il backup Android è
disattivato; disinstallazione o cancellazione dei dati rimuovono questi dati.

## Identità e configurazione

- `com.finret.app` è un **identificativo provvisorio**: il titolare deve
  verificare di poterlo utilizzare e sceglierne uno definitivo prima della
  prima pubblicazione. Aggiornare coerentemente `capacitor.config.ts`,
  `applicationId` e `namespace` in `android/app/build.gradle`, package e
  percorso di `MainActivity.java`, le stringhe `package_name` e
  `custom_url_scheme` e il test Android. Dopo la pubblicazione l'ID identifica
  in modo permanente l'app su Play.
- Il progetto dichiara `targetSdkVersion` e `compileSdkVersion` 36 e
  `minSdkVersion` 24 in `android/variables.gradle`. Il rispetto dei requisiti
  Play va verificato nuovamente al momento dell'invio.
- La versione Android è in `android/app/build.gradle`: incrementare sempre
  `versionCode` per ogni caricamento e aggiornare `versionName`.
- Le icone native sono derivate dall'icona AS_FInance con `npm run icons`.
  La schermata iniziale usa gli stessi colori e l'icona adattiva.

## Preparazione senza generare pacchetti

Servono Node.js 22 o superiore, Android Studio 2025.2.1 o successivo e Android
SDK 36. Per aggiornare i file web inclusi nel progetto Android:

```bash
npm ci
npm run android:sync
```

Il secondo comando crea la sola build web `dist/` e sincronizza le risorse
nel progetto Android. Non esegue una build Gradle e non produce APK o AAB.
`npm run android:open` apre il progetto in Android Studio: non avviare Run,
Build o Generate Signed Bundle su un computer dove non è consentito.

## Prima della pubblicazione, su una macchina autorizzata

1. Verificare l'identificativo definitivo, versione, icona, schermata iniziale,
   tema e interfaccia con barre di sistema, tastiera, rotazione e dimensioni
   diverse. Provare simulazioni, grafici, persistenza, riavvio, aggiornamento e
   funzionamento offline su dispositivo reale e versioni Android supportate.
   Esaminare anche gli avvisi di `npm audit`: alla preparazione sono presenti
   segnalazioni nelle dipendenze di sviluppo e una vulnerabilità XSS moderata
   in ECharts 5.6.0; la correzione proposta richiede un aggiornamento maggiore
   e il collaudo dei grafici.
2. Configurare la firma di rilascio e Play App Signing, custodendo la chiave di
   caricamento fuori dal repository. Generare da Android Studio un **Android
   App Bundle firmato (.aab)**: Google Play lo usa per produrre gli APK destinati
   ai dispositivi. Non inserire credenziali o chiavi nel repository.
3. Preparare la scheda Play, screenshot reali, classificazione contenuti,
   informativa privacy pubblica e dichiarazione Data safety sulla base dei dati
   e dei componenti effettivamente presenti nella versione distribuita.
   Completare anche la dichiarazione delle funzionalità finanziarie, scegliendo
   la categoria in base alle funzioni effettive; verificare gli obblighi per i
   paesi di distribuzione. I nuovi account personali possono avere requisiti
   aggiuntivi di test e verifica.
4. Caricare il bundle su una traccia di test Play e completare le verifiche e
   gli eventuali requisiti del proprio account prima della produzione.

La configurazione non sostituisce il collaudo Android né garantisce
l'approvazione dello store. Alla data di preparazione non è stato generato né
testato alcun pacchetto Android su questo computer.

Riferimenti: [Capacitor Android](https://capacitorjs.com/docs/android),
[versione API richiesta da Google Play](https://support.google.com/googleplay/android-developer/answer/11926878),
[Android App Bundle](https://developer.android.com/guide/app-bundle),
[dichiarazione delle funzionalità finanziarie](https://support.google.com/googleplay/android-developer/answer/13849271).
