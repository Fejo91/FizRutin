# FizRutin

Helyben működő Android-alkalmazás a pénzügyek, határidők, leltár és beszerzések követésére. Expo React Native és TypeScript alapú. Nem kell hozzá fiók, hálózat vagy külön szerver.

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

### Mikor és mennyit kell fizetni?

- A megadható év **1900–9999**. A konkrét dátumnak léteznie kell; január 31-i havi határnapból februárban a hónap utolsó napja lesz. A záródátum önmagában nem hoz létre újabb fizetést: egy egyszeri 12 000 Ft-os januári tétel márciusi zárással is összesen 12 000 Ft.
- Többhavi rezsinél a megadott összeg az időszakra vonatkozik. A **teljes időszak** fizetettként felvéve minden érintett hónapot rendez: 30 000 Ft három hónapra 10 000 + 10 000 + 10 000 Ft. A kerekítés után is pontos a végösszeg. Más ismétlődő díjnál induláskor csak az első alkalmat jelölöd fizetettnek. A korábban ténylegesen rögzített összegeket a frissítés nem osztja át utólag.
- A kapcsolt időszak részlete számít a kártyán, az összesítőben és az értesítésben is. A statisztika esedékesség szerint januárhoz rendel egy januári díjat. Lefedett időszak szerinti felosztásnál az előző decemberre eső rész az előző évbe kerül.
- A Teendők először a legrégebbi elmaradást mutatja, utána a mai és a későbbi teendőket. Az összecsukható háttérlista a rendezettek elérésére is szolgál. A képernyő a kártyákat görgetés közben tölti be. Az Otthon kártya kiemeli a legsürgősebb lejárt vagy hét napon belül esedékes határidőt.

- Az éven átívelő egyszeri díj sem sorozat: a 2027. január 10. – 2028. január 9. időszakra megadott 12 000 Ft egyetlen esedékesség. Az előjelzés és az esedékesség napi értesítés ettől még két külön jelzés lehet. A **Rezsi** havi szabálya nem vonatkozik a **Heti** emlékeztetőre, ha közben típust váltasz.
- Új vagy módosított kapcsolt elszámolási időszak nem fedheti át a többit. Ütközésnél megnyitható a meglévő időszak; a régi átfedéseket kézzel kell egyeztetni. A **Sorozat** törlése előtt ellenőrizd az érintett időszakok és befizetések számát. Az egyetlen időszak törlése külön művelet. A legutóbbi módosítás visszavonható.

## Otthon

A **Teendők → Otthon** kártyáról nyílik. Az öt alsó fül megmaradt. A hat számláló szűrt listára visz. A hamarosan lejáró csoport a mai naptól a 90. napig tart. Az elfogyott tételek nem szerepelnek még egyszer a pozitív, de minimumon vagy alatta lévő készletek között.

- **Okmányok és határidők** – megnevezés és dátum elég az induláshoz. A részleteknél kategória, kapcsolt tétel, hely, megjegyzés és becslés adható meg. A naptári kártya a megfelelő adatlapot nyitja. A Megújítva megőrzi a korábbi érvényességet. A tényleges költség külön kérésre kerül a költések közé. A javítás ugyanazt a könyvelést módosítja. A határidő végleges törlése a már könyvelt kiadást önálló költésként hagyja meg.
- **Otthoni leltár** – fogyóeszközök és tartós tárgyak. A garancia és karbantartás határideje mindkét nézetben ugyanaz a rekord. A tárgy archiválásakor a hozzá tartozó aktív garancia és karbantartás szünetel. Visszaállításkor csak a tárggyal együtt archivált határidő éled fel.
- **Beszerzések** – minimum elérésekor a rendszer a célkészletből levonja az aktuális és a már úton lévő mennyiséget. A hiányt szükség esetén kiszerelésre kerekíti. Az automatikus listázás külön kapcsolható. Kézzel leltár nélkül is létrehozható igény. Az egységár becslés, nem pénzmozgás. A rendelés nem növeli a készletet, a részleges vagy teljes átvétel igen.
- **Bevásárlólista** – a kapcsolt sor kipipálása átvétel. Az ár az adott vásárlás teljes ára. A csoporthoz kapcsolt nyugtát a listás árak helyett számítjuk. Téves átvételnél a teljesített sorra koppints. A visszavonás nem eredményezhet negatív készletet. A törlés csak az előzményt és a hozzá tartozó listás árat törli, a készletet és a külön felvett nyugtát nem.
- **Tárolási helyek** – egymásba ágyazott, kereshető helyek. Átnevezéskor a kapcsolatok megmaradnak. Törléskor szükség esetén válassz másik helyet.
- **Készletmozgások** – nyitás, fogyasztás, beszerzés, bevétel, korrekció, selejtezés, áthelyezés és visszavonás. A gyors ±1 utolsó művelete 9 másodpercig visszavonható. Darabos egységeknél egész számot, más egységeknél legfeljebb három tizedesjegyet használj. A tizedesvessző is működik.

### Eszközcsoportok

1. Az **Otthoni leltárban** vedd fel a tartalék fogkefét fogyóeszközként. A készlet darabszám; a kiszerelés azt adja meg, hány darab van egy csomagban. Kapcsold be a készletfigyelést, és ha szeretnéd, az automatikus listázást is.
2. Ha vezetnéd a cseréket, a **Napló és karbantartás** alatt hozz létre egy általános témát és benne egy ismétlődő tervet.
3. Az **Otthon → Eszközcsoportok → Új eszközcsoport** képernyőn adj nevet, például „Fogszabályzó és ápolás”. Válassz ikont, színt, tetszés szerint jegyzetet és kedvenc jelölést. Add hozzá a meglévő fogkefét, válaszd ki a témát, majd a tételhez a cseretervet. A kedvenceket az Otthon tetejéről közvetlenül megnyithatod.
4. A **Bontás** egy egységet vesz le a készletből. Témával naplóbejegyzést is készít; hozzárendelt tervnél a **Csere** annak teljesítését és a következő határt is kezeli. Kilométeres tervnél add meg a mai óraállást. A minimum elérésekor a megszokott beszerzési szabályok érvényesek. Új kiadás nem keletkezik.
5. Tévedéskor a **Visszavonás** együtt állítja vissza a készletet, igényt, listát és naplót. Ezt még a következő adatmódosítás és a csoport bezárása előtt használd. A készletmozgás és ellenmozgása látható marad.

Egy termék több csoporthoz is tartozhat. Mindegyik ugyanazt a készletet és beszerzést mutatja, a csoport törlése csak a csoportot érinti. A **+1 db** és **+1 csomag (30 db)** közvetlen készletnövelés. Már nyitott rendelésnél ehelyett nyisd meg az igényt, és az **Átvettem** műveletet használd, hogy a fennmaradó mennyiség is csökkenjen. Részátvételnél csak a most fizetett összeget add meg.

### Rendezés, tervezés és nyugták

- A folyamatos láthatóság nem új esedékesség. Esedékesség szerinti éves tervben 12 000 Ft/alkalom mellett éves: 12 000, féléves: 24 000, negyedéves: 48 000, havi: 144 000 Ft. A rendezés a tényleges összeget módosítja. A rövid hónapok az utolsó érvényes napot használják. A lefedett időszak nézet külön osztja szét a díjakat.
- A naptár fejlécében évszámot is beírhatsz, majd választhatsz hónapot. A kinyitott okmányon az **Ugrás a naptárban** az adott határidőhöz visz. Visszalépéskor az Otthon aloldalai megőrzik a keresést, szűrést és pozíciót. A **Listatétel megnyitása** az adott beszerzés sorait mutatja, a **Teljes lista** oldja fel a szűrőt.
- Vásárláskor a teljes sorárat add meg. Mennyiségmódosításkor a teljes árat újra meg kell adni, a becsült egységár külön adat. Tényleges átvétel jövőbeli napra nem rögzíthető, a tervezett dátum lehet későbbi.
- Nyugtához a gyűjtőt kézzel válaszd ki. Azonos dátum és végösszeg nem elegendő. Visszavonás után a nyugta megmarad. A **Vissza az eredeti nyugtára** a korábbi dátumra és gyűjtőbe helyezi a sort, az **Új vásárlás külön** önálló tételként számolja el. Azonos mennyiségű részátvételeknél válaszd ki a nyugtát. Összevont mennyiségnél lépj vissza, és az eredeti részleteket külön vedd át. A frissítés előtt megszűnt kapcsolatokat a program nem találja ki.

### Napló és karbantartás

**Teendők → Otthon → Napló és karbantartás → Témák → Új naplótéma.** Általános témához (pl. kert, klíma, felújítás, tanulás) nem kell járműadat. Járműhöz az óraállást és a leolvasás dátumát add meg; a rendszám nem kötelező.

- **Bejegyzés**: megtörtént esemény, utólag is felvihető. **Új terv**: egyszeri cél vagy havonta, többhavonta, illetve járműnél kilométerenként ismétlődő teendő. Érvényes dátumtartomány: 1900-01-01 – 9999-12-31. A jövőt tervként rögzítsd. Egy ismétlődés 1–1200 hónap lehet. Mindig a következő esedékesség látszik.
- Példa: **Vezérléscsere** → 60 000 km → **Az utolsó elvégzést is rögzítem** → 85 000 km. A következő cél 145 000 km. A dátum csak kilométeres előzménynél hagyható üresen. A később felírt 50 000 km-es, korábbi csere nem tolja el az esedékességet. Az olajcsere és a gumik ellenőrzése külön terv lehet. A számok felhasználói példák.
- Első cél vagy előzmény nélkül az ismétlődéshez még nincs kiindulópont. Két határnál az előbb elért számít. Az **Elvégeztem** a tényleges dátumtól vagy állástól indítja a következő ciklust. A kilométeróra kézi adat, nincs GPS vagy automatikus járműkapcsolat. Elírásnál a kisebb érték jóváhagyást igényel, és nem lehet a korábbi bejegyzéseknél kisebb.
- A jármű óraállását a naplóból gyorsan frissítheted. Visszalépéskor a lista megőrzi a keresést, szűrést és helyzetet. Ha a jelenlegi óraállást bizonyíthatóan az éppen javított bejegyzés adta, kisebb érték előtt ellenőrizd a következő határt, majd válaszd a közös vagy csak a bejegyzést érintő javítást. Független leolvasást nem csökkentünk. A régi, forrás nélküli óraállást külön kell javítani.
- Téves kilométer elérése után a határ alá javítva újra érvényesülhet az előjelzés és az esedékesség. A már tényleg elmúlt dátumos jelzést nem ismételjük meg. Régi nyugtázásban nem mindig ismert az előjelzéskori kilométerhatár: ezt nem találgatjuk.
- A kártyán látható az utolsó alkalom, az **Előzmények** a tervhez tartozó eseményeket mutatja. A témán belül az önálló események is kereshetők. A téves bejegyzés javítható és törölhető, a téma és a terv archiválható, később visszaállítható. A törlés nem tekeri vissza a jármű óráját.
- A megadott költség alapból csak naplóadat. A **Kiadásként is elszámolom** pozitív összeggel és dátummal egy kapcsolt kiadást hoz létre. Ezt a naplóból módosíthatod vagy vonhatod vissza. A naptárban egyszer látszik; a statisztika a 25 évnél régebbi kiadásokat is tartalmazza. Külön felvitt nyugtát nem kapcsolunk automatikusan. Dátum nélkül nincs naptári hely és pénzügyi könyvelés.
- A közeledő és esedékes tervek a Teendők oldalon is megjelennek. A dátumos jelzések budapesti idő szerint 09:00-ra készülnek. Androidon a **Napló és karbantartás** csatorna és a terv saját kapcsolója számít. A rendszer az előjelzést, majd az esedékességet külön kezeli, több egyszerre aktuális jelzést összevonhat. A diszkrét mód elrejti a részleteket.

- Ha új tervnél törlöd az ismétlődést, a korábban bekapcsolt „utolsó elvégzés” nem teljesíti a jövőbeli egyszeri tervet. Egy 09:00-ra tervezett, 09:01-kor még kézbesítésre váró jelzést átnevezés vagy diszkrét módra váltás esetén sem tekintünk pusztán az idő alapján megjelenítettnek.

### Otthoni értesítések

Az Otthon fejlécének harangjánál ellenőrizhető az Android-engedély, az ütemezés és a hiányzó jelzések javítása. A határidők alapból 90, 30, 7 és 1 nappal előtte, valamint a lejárat napján 09:00-kor jeleznek. Az időpont és a napok tételenként módosíthatók. Diszkrét módban a megnevezés a teljes értesítésből kimarad. A számítás a budapesti naptárt követi. A tavaszi kimaradó órát előretoljuk, az őszi ismétlődő óránál az első előfordulást használjuk.

Készlethiánynál választható az azonnali, a napi összesített és a kikapcsolt mód. A termékenkénti kapcsoló is számít. Az azonnali jelzés alapból hiányciklusonként egyszer érkezik; új ciklushoz a minimum fölé kell emelni, majd újra csökkenteni a készletet. A halasztás a választott napra új jelzést kér. A készüléken tárolt nyugtázások nem részei a JSON-nak.

Androidon az app közös, legfeljebb **240 jövőbeli időpontot** kezelő keretet használ a fizetésekhez, hagyományos emlékeztetőkhöz, határidőkhöz, naplótervekhez és készletjelzésekhez. Ez alkalmazáson belüli korlát. A közelebbi időpont élvez elsőbbséget, egyezéskor a sürgősség, majd stabil azonosító dönt. Az állandó fizetési és bevásárlási összefoglalók külön csatornán maradnak.

A korábbi 12 alkalom helyett 400 napos gördülő feladatterv készül; ha csak később van első nyitott alkalom, az is jelölhető. A napi készletösszesítő egyes esetekben 30 napos ablakkal működik. Indulás, előtérbe hozás, napváltás és módosítás frissíti a tervet. Hosszabb kihagyáskor nyisd meg az appot az utánpótláshoz. A harangnál manuálisan is kérhetsz ellenőrzést. Az okmány részletei a rendszerből visszaolvasott következő ütemezést, hibát vagy kapacitáshiányt jelzik. Ez nem igazolja a kézbesítést: az Android engedélyei, csatornái és energiatakarékossága számítanak. Weben nincs Android-értesítés.

## Adatmegőrzés

- Az adatok helyben, automatikusan mentődnek, és normál alkalmazásfrissítéskor megmaradnak.
- Eszközcsoportokkal **12**-es JSON készül, a napló meglétét külön jelöljük és a tétel-, téma- és tervhivatkozásokat ellenőrizzük. A kézi, automatikus és import előtti mentésben is megmaradnak a csoportok. Csoportok nélkül, napló használatakor a JSON verziója **11**: a feladatok, költések, bevásárlólista, határidők, leltár és beállítások mellett a témák, tervek, bejegyzések és a kapcsolt kiadások is átkerülnek. Napló és csoportok nélkül továbbra is 10-es JSON készül. A régebbi alkalmazás nem tudja beolvasni az újabb mentésformátumot. Készülékfüggő értesítésazonosítót nem visz át. A fájl olvasható szöveg, tartsd védett helyen. A beillesztés korlátja 20 millió karakter. A fájlos átvitel mérethatára **60 000 000 bájt** UTF-8-ban (az eddigi 20 millió UTF-16 kódegység legfeljebb ennyi). Ez nem ígéret arra, hogy egy ekkora fájl tartalma a készüléken elfér.
- A Beállítások a jelenlegi JSON méretét mutatja; 20 MB-tól előre figyelmeztet. A nagy mentést fájlként használd. Az írás és a fájlolvasás részletekben történik, rendszeresen visszaadva a vezérlést a felületnek. Az import ellenőrzéséhez és véglegesítéséhez továbbra is kell memória és átmeneti szabad hely.
- Egyetlen beazonosítható hibás kezdő- vagy záróév esetén a betöltési hibalapon megadható a helyes év. A javítás ellenőrzi a dátumsorrendet és az előzménykulcsokat, ütközésnél nem ír, az eredeti tétellistát külön helyi másolatban őrzi meg. Az azonosíthatatlan hibát nem törli. Hiányzó szülővel vagy hibás nyugtakapcsolattal a korábbi verziók importja is megáll.
- **Frissítéskor** a korábbi helyi adatok beolvasódnak, az új modul üresen indul. **Visszaállításkor** a teljes, 5–9. verziós mentés jóváhagyása kiüríti az abban még nem szereplő Otthon modult is. Előbb készíts friss exportot! A korábbi részleges mentés a hiányzó részeket megőrzi, ütköző kapcsolatokkal nem alkalmazható. A 10–12-es teljes mentés minden adatot lecserél. A 10-es és 11-es mentések még nem tartalmaznak csoportokat, ezért a visszaállításuk a mostani csoportokat is kiveszi az aktív adatokból. A 10-esben nincs Napló, így annak visszatöltése a jelenlegi naplókat is kiveszi az aktív adatokból. Az ellenőrzés megelőzi a véglegesítést.
- Az Android AsyncStorage adatbázisához 50 MiB van beállítva. A nagy értékek legfeljebb 180 000 karakteres darabokban íródnak az inaktív rekeszbe. Az új állapot egyetlen indexcserével válik olvashatóvá. A mozgásnapló külön változáskövetést kap, de a készlettel és vásárlással közösen véglegesül. Írás közben a régi és az új adatoknak egyszerre kell elférniük. A böngésző tárhelye ettől különálló és kisebb lehet.
- Az eredeti nyugtához visszatérés választható kapcsolati adata a `pendingReceipt`. A korábbi helyi adatok ellenőrzés után automatikusan lapozott formába kerülnek. A készletmozgások lapjai 100, a termékek 16, az igények, naplótémák és tervek 32, a bejegyzések, vásárlások és költések 64 sorosak. A végéről számozott lapok nem tolódnak el új mozgáskor. A módosult lapok és ellenőrzőösszegeik közös indexcserével válnak érvényessé. Korábbi appverzióra visszaállás előtt exportálj: a régi app a lapozott helyi tárat nem ismeri.
- Importkor az ép kiinduló állapot ellenőrzött v10, v11 vagy v12 másolata a cserével együtt rögzül. Androidon két váltott privát fájlból mindig az adatbázisban kijelölt a visszaállítási példány. A fájlt még az indexcsere előtt visszaolvassuk, ellenőrizzük a méretét, az ellenőrzőösszegét és az adatkapcsolatait. A korábbi közvetlen JSON és a webes változat is olvasható marad. Teljes importnál a bájtra egyező adatlapokat nem írjuk újra. A **Beállítások → Import előtti állapot visszaállítása** a legutóbbi import előtti állapothoz visz vissza. Egy ilyen másolat marad, azt a következő import lecseréli. Helyhiánynál vagy sikertelen ellenőrzésnél a csere nem történik meg. Sérült kiinduló tárra csak teljes mentést tölts vissza: a hibás adatokat külön nyers formában őrizzük meg fejlesztői mentéshez, azok nem állíthatók vissza egy gombbal.
- Ha a helyi tár az indexcsere közben hibát jelez, az app felfüggeszti az írást. Az új indexet és a hozzá tartozó lapokat visszaellenőrzi; ha a régi index maradt aktív, az import nem történt meg. Bizonytalan eredménynél lezárja a régi írási sort és újratölti a tényleges állapotot. Ha ez sem sikerül, a szerkesztés tiltva marad. Ilyenkor ne töröld az app adatait.
- Az automatikus, kétgenerációs eszközmentés a gyors változtatásokat 5 másodpercig összegyűjti, háttérbe lépéskor megpróbálja azonnal elindítani a mentést. Az előzőleg mentett, változatlan állapotról nem készít újabb teljes JSON-t. Ez nem késlelteti a normál helyi mentést. A kézi export és a külső másolat külön állapot: a 90 napos emlékeztető csak a felhasználó által igazolt külső fájl dátumától számít.
- A kézi JSON-exportot rendszeresen külső helyre is el kell menteni. Az alkalmazás eltávolítása, az Android „Adatok törlése” művelete, a telefon elvesztése vagy gyári visszaállítása a helyi adatokat és a helyi gördülő mentést is eltávolíthatja.
- A csomagazonosító (`com.sheva91.FizRutin`) és az EAS-projekt azonosítója kiadások között nem változtatható meg adatvesztés nélküli frissítéshez.

## Fejlesztés és ellenőrzés

1. `npm install`
2. `npm start` vagy webes előnézethez `npm run web`
3. Típusellenőrzés: `npm run typecheck`; típusellenőrzés és webes export: `npm run check`
4. Expo projektellenőrzés: `npx expo-doctor`
5. Minden automatizált teszt: `npm test`. A `test:home` a szimulált értesítéseket, hibás és megszakított mentéseket, a 2000 tételes és 30 000 mozgásos terhelést, valamint az App.tsx meglévő önellenőrzéseit is futtatja.
6. Android JavaScript és erőforrások helyi ellenőrzése: `npx expo export --platform android --output-dir .expo-android-check`. Ez nem APK és nem helyettesíti a telefonos tesztet.

### Reprodukálható mérések

Node 22.19.0, helyi futás, kizárólag mesterséges adatok. Az összehasonlításhoz a Git-előzmények is szükségesek. A számok gépterheléstől függenek, nem Android- vagy képernyőmérések. A pénzügyi hibajavítások szándékosan eltérő eredményeit külön regressziós esetek ellenőrzik.

**Óraállás szerkesztése, a `d48f223` változathoz viszonyítva** – `npm run bench:journal-pipeline`. A kiinduló állapot már betöltött napló, 100 jármű, 100 terv és aktív előzménykeresés. Az eredmény 11 váltott mérés mediánja.

| Bejegyzés | Előtte | Utána | Eredeti előzménytömb számozott elemeinek olvasása |
| ---: | ---: | ---: | ---: |
| 10 000 | 259,16 ms | 18,22 ms | 50 000 → 0 |
| 50 000 | 1 031,88 ms | 16,69 ms | 250 000 → 0 |

A mérés az óraállás mentésétől a módosult adatlapok előkészítésén át a Teendők, Otthon, Napló keresése és az értesítési terv adatainak előállításáig tart. Külön ellenőrzi a sorrend, a jelzések és az utólag kért havi bontás egyezését. A nulla olvasás a már indexelt előzménytömbre vonatkozik, nem a teljes munkára. Az első betöltés, az új bejegyzés, a tényleges lemezírás, a React kirajzolása és a natív kézbesítés nincs a mérésben.

**Ellenőrzési határok**

- Automatizált: `npm test`, `npm run typecheck`, `npm run check` és Android-export. A pénzügyi számítások, az érvényességi időszakok és a készlet/napló közös visszavonása konkrét eredményeket ellenőrző teszteket kaptak.
- Szimulált: két eltérő, 65 költéses állapot importja, hibát jelző indexírás, újraolvasási hiba és új költés. Ellenőrzött siker után 65 importált és egy új sor, nulla régi sor marad. A 09:00-kor ütemezett, 09:01-kor még várakozó értesítést tesztadapterrel vizsgáljuk.
- Webes próba: 360 és 320 CSS-képpont, utóbbin nagyított betűk, hosszú magyar név, fókuszváltás, kedvenc, bontás, visszavonás, 30-ból 1 átvétele és 29 fennmaradó darab; megerősítés megszakítása. Nem Android-emuláció.
- Fizikai Androidon még ellenőrizendő a tényleges rendszerbetűméret, a megnyíló billentyűzet melletti mentés, a lezárt képernyőn késő értesítés átnevezése és diszkrét módja, valamint az import megszakítása és újraindítása elkülönített tesztadatokkal.

**Korábbi összehasonlító mérések** (eltérő kiinduló verziók és mérési határok):

| Parancs | Adatok és mérés | Korábbi → a méréskori eredmény |
| --- | --- | --- |
| `npm run bench:tasks` | 1000 havi díj, 100 gyermek, 24 hónap, 7 mérés mediánja, azonos kártyák | `40a92bb`: 1011,91 → 131,29 ms |
| `npm run bench:journal` | 100 jármű és terv, 10 000 bejegyzés (5000 könyvelt), 100 leolvasás | `40a92bb`: 5190,08 → 6,58 ms; leolvasásonként 5 → 0 teljes naplóbejárás |
| ugyanaz, 66 keresés és szűrés | az index felépítésével együtt; azonos állapot, esedékesség és sorrend | 3469,35 → 255,79 ms |
| `npm run bench:storage` | 2000 termék, 30 000 mozgás és 100 egymás utáni −1; mentési idő, visszaolvasás ellenőrizve, memóriabeli SQLite | `6e7adac`: 7944 → 199 ms; 514 733 161 → 2 010 272 írt karakter indexszel |
| `npm run bench:finance` | 3 év, 100 havi díj, 2000 költés és 2000 vásárlási sor; 11 váltott futás mediánja | `6e7adac`: 80,89 → 21,14 ms |

- `npm run bench:backup`: 1000–46 900 naplósor, memóriabeli célpuffer, lemez és natív híd nélkül. 40 500 sor, 51 748 831 bájt: a régi egyszeri JSON-képzés 249,3 ms volt, és az eredmény meghaladta a régi korlátot. A részletekben végzett írás 1039,9 ms, ebből a leghosszabb megszakítás nélküli szakasz 7,3 ms, 70 átadás. Visszaolvasás és ellenőrzés 1576 ms. A teljes idő nőtt; a cél a felület rövidebb blokkolása. A közel 60 MB-os próbánál nagyjából 73 MiB többletet mutatott a JS-memória mintavétele olvasáskor; nem a folyamat teljes memóriaigénye.
- A bevásárlási tesztben 30 000 mozgásnál egy nyitott kézi sor átnevezése 60 000 helyett 0 mozgássort olvas. Árváltozás és közös vásárlási nap módosítása esetén a kapcsolt készlet és nyugta egyezését is ellenőrizzük.
- Androidon külön ellenőrizendő: 320–360 dp és nagy betűméret, hosszú listák, billentyűzet, 88 000 → 98 000 → 88 000 km javítás 90 000 km-es céllal, előjelzés és esedékesség újraindítás után, háttérbe küldés mentés közben, nagy fájl kiválasztása, megosztása és visszaállítása, kevés szabad hely. Csak elkülönített tesztpéldányban próbáld a hibás adatokat és a tárhely megtelését.

Telefonos próba friss mentés után: vegyél fel egy ma lejáró határidőt pár perccel későbbi jelzéssel. Zárd be a felületet, nyisd meg a jelzésből, újítsd meg és ellenőrizd a korábbi időszakot és az egyszeri kiadást. Ellenőrizd az engedély tiltását, az ütemezés javítását és a zárolt képernyőt is. Hozz létre egy 3 db-os, 2 minimumú és 5 célkészletű terméket automatikus listázással. Két fogyasztás után egy 4 db-os sornak kell maradnia. Kipipálás után 5 db, visszavonás után 1 db várható. Próbálj részleges átvételt, újraindítást és tesztadatokkal JSON-visszaállítást is.

Az állandó fizetési összefoglaló apphasználatkor (napváltáskor is), valamint az apphoz visszatéréskor frissül. Bezárt appnál az utoljára kiszámított állapot marad meg; a már ütemezett esedékességi értesítések ettől függetlenül működnek. Az értesítéshez Android-engedély és engedélyezett „Rendezetlen fizetések” csatorna szükséges. Az Android-verzió és a telefon beállításai befolyásolhatják a láthatóságot.

## Android APK

Az `eas.json` `preview` profilja telepíthető APK-t készít, automatikusan növelt Android-verziókóddal:

```powershell
eas build --platform android --profile preview
```

## Fontos fájlok

- `App.tsx` – képernyők, navigáció, import/export és a modulok összekapcsolása
- `src/garage/` – általános és járműnaplók, ismétlődés, óraállás, értesítések, pénzügyi és naptári kapcsolatok
- `src/finance/` – közös esedékességek, naptári összesítés, statisztikai számítás és képernyő
- `src/home/receipts.ts`, `backupPolicy.ts`, `persistLedger.ts`, `storage.ts` – nyugtakapcsolatok, mentési szabályok és lapozott helyi tár
- `src/notifications/` és `src/home/alerts.ts` – összefoglalók és közös ütemezés
- `src/home/HomeScreen.tsx`, `Deadline*.tsx`, `Stock*.tsx` – Otthon, listák, kártyák és szerkesztők
- `src/home/types.ts`, `ledger.ts`, `deadlines.ts`, `stock*.ts` – közös adatok, kapcsolatok, üzleti szabályok és ellenőrzések
- `src/home/storage.ts`, `persistLedger.ts` – helyi tranzakció és mozgásnapló
- `src/home/alerts.ts`, `useHomeNotifications.ts` – tervezés és Android-illesztés
- `app.json` – Expo/Android konfiguráció és stabil csomagazonosító
- `plugins/withAsyncStorageSize.js` – nagyobb Android AsyncStorage-adatbázis konfigurációja
- `eas.json` – APK- és production buildprofilok
