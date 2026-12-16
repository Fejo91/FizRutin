# FizRutin

Offline-first Android alkalmazás fizetési kötelezettségek, emlékeztetők, költések és bevásárlások követésére. Expo React Native és TypeScript alapú.

## Fő funkciók

- Ismétlődő vagy egyszeri fizetések és emlékeztetők, tényleges rendezési összeggel és időponttal.
- Éves, féléves, negyedéves, havi, heti és napi ismétlődés; rendezés után az újramegjelenés időszakkezdésre vagy az esedékesség előtti megadott napra állítható.
- A rendezett kártya az aktív Teendők közül eltűnik, de az összecsukott előzményből vagy a közvetlen visszavonás gombbal helyreállítható.
- Szerkeszthető, visszavonható és törölhető teljesítések; megjegyzések a kész kártyákon is láthatók.
- Havi naptár, költéslista és többéves statisztikák.
- Bevásárlólista opcionális árakkal, közös vásárlási gyűjtővel és folyamatos Android-értesítéssel.
- Halk Android-összefoglaló az aktív, rendezetlen fizetésekről, darabszámmal és ismert összeggel. Rendezés, visszavonás, törlés vagy import után frissül; üres listánál eltűnik. A Beállítások → Értesítések alatt kapcsolható, megérintve a Teendők nyílik meg.
- Kézi költésrögzítés, QR/vonalkód-beolvasás és telefonos OCR-ből kimásolt nyugtaszöveg feldolgozása.
- Teljes JSON-export és ellenőrzött, tranzakciós visszaállítás.

## Adatmegőrzés

- Az adatok helyben, automatikusan mentődnek, és normál alkalmazásfrissítéskor megmaradnak.
- Az Android-adatbázis számára 50 MB-os keret van beállítva, így sok évnyi szöveges rekordnak marad tartaléka.
- Az app kétgenerációs, gördülő eszközmentést tart fenn, és a mentési hibát láthatóan jelzi.
- A kézi JSON-exportot rendszeresen külső helyre is el kell menteni. Az alkalmazás eltávolítása, az Android „Adatok törlése” művelete, a telefon elvesztése vagy gyári visszaállítása a helyi adatokat és a helyi gördülő mentést is eltávolíthatja.
- A csomagazonosító (`com.sheva91.FizRutin`) és az EAS-projekt azonosítója kiadások között nem változtatható meg adatvesztés nélküli frissítéshez.

## Fejlesztés és ellenőrzés

1. `npm install`
2. `npm start` vagy webes előnézethez `npm run web`
3. Teljes ellenőrzés: `npm run check`
4. Expo projektellenőrzés: `npx expo-doctor`
5. Fizetési összefoglaló regressziós tesztek: `npm run test:notifications`

Az állandó fizetési összefoglaló apphasználatkor (napváltáskor is), valamint az apphoz visszatéréskor frissül. Bezárt appnál az utoljára kiszámított állapot marad meg; a már ütemezett esedékességi értesítések ettől függetlenül működnek. Az értesítéshez Android-engedély és engedélyezett „Rendezetlen fizetések” csatorna szükséges. Az Android-verzió és a telefon beállításai befolyásolhatják a láthatóságot.

## Android APK

Az `eas.json` `preview` profilja telepíthető APK-t készít, automatikusan növelt Android-verziókóddal:

```powershell
eas build --platform android --profile preview
```

## Fontos fájlok

- `App.tsx` – képernyők, üzleti logika, import/export és helyi mentés
- `app.json` – Expo/Android konfiguráció és stabil csomagazonosító
- `plugins/withAsyncStorageSize.js` – nagyobb Android AsyncStorage-adatbázis konfigurációja
- `eas.json` – APK- és production buildprofilok
