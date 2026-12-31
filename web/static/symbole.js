import { vereine, verknuepfe, versetze, grenzen, zuege, ladeSchrift } from './schriftzug.js';

const S = 1000;
const P = (x, y) => ({ X: Math.round(x * S), Y: Math.round(y * S) });
const poly = (...z) => z.reduce((a, _, i) => (i % 2 ? a : [...a, P(z[i], z[i + 1])]), []);
const ellipse = (cx, cy, rx, ry = rx, grad = 0) => {
  const w = grad * Math.PI / 180;
  return Array.from({ length: 72 }, (_, i) => {
    const t = 2 * Math.PI * i / 72, x = rx * Math.cos(t), y = ry * Math.sin(t);
    return P(cx + x * Math.cos(w) - y * Math.sin(w), cy + x * Math.sin(w) + y * Math.cos(w));
  });
};
function bezier(x, y, ...z) {
  const aus = [P(x, y)];
  for (let i = 0; i < z.length; i += 6) {
    const [a, b, c, d, e, f] = z.slice(i, i + 6);
    for (let k = 1; k <= 24; k++) {
      const t = k / 24, u = 1 - t;
      aus.push(P(u * u * u * x + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * e, u * u * u * y + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * f));
    }
    x = e; y = f;
  }
  return aus;
}
function strich(breite, ...z) {
  const C = window.ClipperLib, o = new C.ClipperOffset(2, 0.1 * S), aus = new C.Paths();
  o.AddPath(poly(...z), C.JoinType.jtRound, C.EndType.etOpenRound);
  o.Execute(aus, breite / 2 * S);
  return aus;
}
const gleich = k => window.ClipperLib.Clipper.Orientation(k) ? k : [...k].reverse();
const flach = teile => teile.flatMap(t => Array.isArray(t[0]) ? t : [gleich(t)]);
const plus = (...teile) => vereine(flach(teile), null);
const aus = (a, ...teile) => verknuepfe(window.ClipperLib.ClipType.ctDifference, flach([a]), plus(...teile));

const ZEICHNUNG = {
  haus: () => plus(aus(plus(poly(50, 6, 96, 48, 84, 48, 84, 94, 16, 94, 16, 48, 4, 48), poly(68, 12, 80, 12, 80, 34, 68, 24)), poly(40, 94.5, 40, 62, 60, 62, 60, 94.5))),
  herz: () => plus(bezier(50, 92, 20, 70, 4, 52, 4, 32, 4, 17, 15, 8, 28, 8, 38, 8, 46, 14, 50, 23, 54, 14, 62, 8, 72, 8, 85, 8, 96, 17, 96, 32, 96, 52, 80, 70, 50, 92)),
  stern: () => plus(Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 21 : 50, w = -Math.PI / 2 + i * Math.PI / 5; return P(50 + r * Math.cos(w), 53 + r * Math.sin(w)); })),
  pfote: () => plus(bezier(50, 48, 68, 48, 82, 72, 78, 84, 74, 96, 60, 86, 50, 86, 40, 86, 26, 96, 22, 84, 18, 72, 32, 48, 50, 48),
                    ellipse(14, 48, 10, 13, -25), ellipse(36, 24, 11, 14, -8), ellipse(64, 24, 11, 14, 8), ellipse(86, 48, 10, 13, 25)),
  brief: () => plus(aus(poly(4, 20, 96, 20, 96, 80, 4, 80), strich(7, 8, 24, 50, 54, 92, 24))),
  telefon: () => plus(bezier(22, 6, 30, 4, 36, 8, 39, 18, 42, 28, 44, 32, 36, 38, 31, 42, 44, 66, 62, 72, 68, 62, 72, 60, 82, 64, 92, 69, 96, 72, 94, 79, 90, 92, 80, 96, 70, 95, 38, 92, 8, 60, 6, 30, 5, 18, 12, 9, 22, 6)),
  wc: () => plus(ellipse(24, 14, 10), poly(10, 28, 38, 28, 40, 60, 34, 60, 33, 94, 25, 94, 25, 66, 23, 66, 23, 94, 15, 94, 14, 60, 8, 60),
                 ellipse(76, 14, 10), poly(68, 28, 84, 28, 96, 66, 83, 66, 83, 94, 77, 94, 77, 66, 75, 66, 75, 94, 69, 94, 69, 66, 56, 66), poly(48, 4, 52, 4, 52, 96, 48, 96)),
  rauchverbot: () => plus(aus(plus(ellipse(50, 50, 48)), ellipse(50, 50, 37)), strich(10, 21, 21, 79, 79),
                          aus(plus(poly(20, 48, 80, 48, 80, 62, 20, 62)), strich(16, 21, 21, 79, 79), poly(64, 40, 69, 40, 69, 70, 64, 70))),
  pfeil: () => plus(poly(4, 38, 56, 38, 56, 16, 96, 50, 56, 84, 56, 62, 4, 62)),
  blume: () => plus(aus(plus([0, 1, 2, 3, 4, 5].map(i => ellipse(50 + 27 * Math.cos(i * Math.PI / 3), 50 + 27 * Math.sin(i * Math.PI / 3), 21, 17, i * 60))), ellipse(50, 50, 17)), ellipse(50, 50, 11)),
  schneeflocke: () => plus(...[0, 60, 120].map(g => {
    const w = g * Math.PI / 180, r = (l, q) => [50 + l * Math.cos(w) - q * Math.sin(w), 50 + l * Math.sin(w) + q * Math.cos(w)];
    return plus(strich(8, ...r(-44, 0), ...r(44, 0)), strich(7, ...r(32, -13), ...r(20, 0), ...r(32, 13)), strich(7, ...r(-32, -13), ...r(-20, 0), ...r(-32, 13)));
  })),
  baby: () => plus(aus(plus(ellipse(50, 56, 38)), ellipse(37, 52, 5), ellipse(63, 52, 5), strich(6, 36, 70, 43, 76, 50, 78, 57, 76, 64, 70)),
                   strich(7, 48, 20, 46, 9, 56, 5, 62, 10, 60, 16), ellipse(11, 56, 8), ellipse(89, 56, 8)),
};
export const SYMBOLE = [['haus', 'Haus'], ['herz', 'Herz'], ['stern', 'Stern'], ['pfote', 'Pfote'], ['brief', 'Briefumschlag'], ['telefon', 'Telefon'],
  ['wc', 'WC'], ['rauchverbot', 'Rauchverbot'], ['pfeil', 'Pfeil'], ['blume', 'Blume'], ['schneeflocke', 'Schneeflocke'], ['baby', 'Baby']];

const EMOJI = [
  ["Menschen", "😀😄😊😉😍😎🤓😜🤔😴🥳😇🙂😢😱🤫🥰😋👶🧒👦👧👨👩👴👵🙋🚶🏃💃🕺🧘🛌🛀👍👎👌✌🤞👋👏🙏💪👉👈👆👇✋👀👂👃👄🦷🧠👮👷🧑💂🤴👸🎅🤶🧙🧚🧜👻👽🤖💀"],
  ["Tiere & Natur", "🐶🐕🐩🐺🦊🐱🐈🦁🐯🐴🐎🦄🐮🐷🐖🐑🐐🐭🐹🐰🐇🐿🦔🐻🐼🐨🐔🐓🐣🐥🐦🐧🕊🦅🦆🦉🦇🐸🐢🦎🐍🐲🐳🐬🐟🐠🐡🦈🐙🐚🐌🦋🐛🐜🐝🐞🕷🐘🦒🦓🐒🦍🐾🌵🎄🌲🌳🌴🌱🌿🍀🍁🍂🍄💐🌷🌹🌺🌸🌼🌻🌞🌝🌛⭐🌟✨⚡🔥💧🌊🌈☁⛅❄☃⛄☔🌙🌍"],
  ["Essen & Trinken", "🍎🍐🍊🍋🍌🍉🍇🍓🍒🍑🍍🥝🍅🥑🍆🥕🌽🌶🥒🥦🧄🧅🥔🍞🥐🥖🥨🧀🥚🍳🥞🥓🍗🍖🌭🍔🍟🍕🥪🌮🥗🍝🍜🍲🍣🍱🍚🍦🍧🍨🍩🍪🎂🍰🧁🍫🍬🍭🍯🍼🥛☕🍵🍶🍾🍷🍸🍹🍺🍻🥂🥃🥤🍴🥄🔪🧂"],
  ["Freizeit", "⚽🏀🏈⚾🎾🏐🏉🎱🏓🏸🏒🏑🏏⛳🏹🎣🥊🥋🎽⛸🛷🎿⛷🏂🏋🤸🏌🏇🏊🏄🚣🧗🚵🚴🏆🥇🥈🥉🏅🎖🎗🎫🎪🎭🎨🎬🎤🎧🎼🎹🥁🎷🎺🎸🎻🎲🎯🎳🎮🕹🎰🧩🧸🪁🎁🎈🎉🎊🎀"],
  ["Reisen & Orte", "🚗🚕🚙🚌🚎🏎🚓🚑🚒🚐🚚🚛🚜🛴🚲🛵🏍🚨🚂🚆🚊🚉✈🛫🛬🚀🛸🚁🛶⛵🚤🛳⛴🚢⚓⛽🚦🚧🗺🗿🗽🗼🏰🏯🏟🎡🎢🎠⛲⛱🏖🏝⛰🏔🗻🌋🏕⛺🏠🏡🏘🏚🏗🏭🏢🏬🏣🏥🏦🏨🏪🏫💒🏛⛪🕌🛤🛣🌅🌃🌉"],
  ["Haus & Dinge", "🚪🪑🛋🛏🚽🚿🛁🧴🧷🧹🧺🧻🧼🧽🧯🛒🔑🗝🔒🔓🔨⛏🛠🔧🔩⚙🧰🧲🪜💡🔦🕯🔌🔋💻🖥🖨⌨🖱💾💿📱📞☎📟📠📺📻🎙⏰🕰⌚⏳📷📹🔍🔭🔬📡💰💳💎⚖✉📧📨📦📫📮✏✒🖊🖌🖍📝💼📁📅📌📍📎✂🗑📚📖🔖🏷📰🎓👑👒🎩🧢👓🕶👔👕👖🧣🧤🧥👗👘👙👚👛👜🎒👞👟👠👡👢💍💄🌂💊💉🩺🔔🛎🧳🏺"],
  ["Zeichen", "❤🧡💛💚💙💜🖤💔💕💖💘💝☮✝☯♈♉♊♋♌♍♎♏♐♑♒♓♻⚠🚸⛔🚫🚳🚭🚯🚱🚷📵🔞☢☣⬆↗➡↘⬇↙⬅↖↕↔↩↪⤴⤵🔃🔄🔙🔚🔛🔜🔝♿🚹🚺🚻🚼🚾🅿🛂🛄🛅ℹ🆗🆘❌⭕❗❓✅☑✔➕➖➗✖💲©®™🔅🔆📶📳📴🎵🎶💤💢💬💭♠♣♥♦🃏🀄⚜🔱📛🔰⚫⚪🔴🔵⬛⬜🔶🔷🔺🔻💠🔘"],
];
const BILDER = { 'Menschen': '😀', 'Tiere & Natur': '🐶', 'Essen & Trinken': '🍎', 'Freizeit': '⚽', 'Reisen & Orte': '🚗', 'Haus & Dinge': '💡', 'Zeichen': '❤' };
export const KATEGORIEN = [['Beliebt', '⭐', SYMBOLE.map(s => s[0])],
  ...EMOJI.map(([titel, zeichen]) => [titel, BILDER[titel], [...zeichen].map(z => 'e:' + z)])];
const NAMEN = {
  "Menschen": "lachen freude gesicht|grinsen lachen|lächeln froh|zwinkern|verliebt herzaugen|cool sonnenbrille|streber brille nerd|zunge frech|nachdenken|schlafen müde|party feiern|engel heiligenschein|lächeln|weinen traurig träne|schreck angst|psst leise ruhe|verliebt herzen|lecker|baby säugling|kind|junge bub|mädchen|mann papa|frau mama|opa grossvater alt|oma grossmutter alt|melden hallo winken|gehen fussgänger|rennen laufen joggen|tanzen frau|tanzen mann|yoga meditation|schlafen bett schlafzimmer|baden badewanne bad|daumen hoch gut|daumen runter|ok perfekt|frieden victory|glück daumen drücken|winken hallo|applaus klatschen|danke bitte beten|stark muskel fitness|zeigen rechts hand|zeigen links hand|zeigen oben finger|zeigen unten finger|stopp hand|augen schauen|ohr hören|nase|mund lippen|zahn zahnarzt|gehirn|polizist polizei|bauarbeiter helm baustelle|person mensch|wache soldat|prinz krone|prinzessin krone|weihnachtsmann samichlaus|weihnachtsfrau|zauberer magier|fee|meerjungfrau|gespenst geist|alien ausserirdisch|roboter|totenkopf schädel",
  "Tiere & Natur": "hund gesicht|hund|pudel hund|wolf|fuchs|katze gesicht|katze büsi|löwe|tiger|pferd kopf ross|pferd ross|einhorn|kuh gesicht|schwein gesicht|schwein sau|schaf|ziege geiss|maus|hamster meerschweinchen|hase gesicht kaninchen|hase kaninchen|eichhörnchen|igel|bär|panda|koala|huhn henne|hahn güggel|küken ei|küken|vogel|pinguin|taube frieden|adler|ente|eule uhu|fledermaus|frosch|schildkröte|eidechse gecko|schlange|drache|wal|delfin|fisch|tropenfisch|kugelfisch|hai|krake tintenfisch|muschel|schnecke|schmetterling|raupe|ameise|biene|marienkäfer käfer|spinne|elefant|giraffe|zebra|affe|gorilla|pfoten tatzen hund katze|kaktus|weihnachtsbaum christbaum|tanne baum wald|baum|palme ferien|setzling pflanze|zweig kräuter blätter|kleeblatt glück|ahorn blatt herbst|blätter herbst|pilz|blumenstrauss|tulpe blume|rose blume|hibiskus blume|blüte kirschblüte|blume margerite|sonnenblume blume|sonne gesicht|mond gesicht|mond halbmond gesicht|stern|stern leuchten|sterne funkeln glitzer|blitz strom|feuer flamme|tropfen wasser|welle meer see|regenbogen|wolke|wetter sonne wolke|schneeflocke winter|schneemann schnee|schneemann winter|regenschirm regen|mond sichel nacht|erde welt globus",
  "Essen & Trinken": "apfel|birne|orange mandarine|zitrone|banane|melone wassermelone|trauben wein|erdbeere|kirschen|pfirsich|ananas|kiwi|tomate|avocado|aubergine|karotte rüebli|mais|chili peperoni scharf|gurke|brokkoli gemüse|knoblauch|zwiebel|kartoffel|brot|gipfeli croissant|baguette brot|brezel|käse|ei|spiegelei kochen küche|pancakes pfannkuchen|speck|poulet fleisch keule|fleisch knochen|hotdog|hamburger burger|pommes frites|pizza|sandwich|taco|salat|spaghetti pasta|ramen suppe nudeln|eintopf fondue topf|sushi|bento lunch|reis|softeis glace|glace eis|eis glace becher|donut|guetzli keks cookie|torte geburtstag kuchen|kuchen stück|cupcake muffin|schokolade|bonbon zältli|lutscher|honig|schoppen babyflasche|milch glas|kaffee tasse|tee|sake|champagner sekt flasche|wein glas|cocktail bar|drink tropisch|bier|biere anstossen prost|anstossen champagner|whisky|getränk becher|besteck gabel messer restaurant|löffel|messer küche|salz streuer",
  "Freizeit": "fussball ball|basketball|football|baseball|tennis|volleyball|rugby|billard|tischtennis pingpong|badminton federball|eishockey hockey|unihockey feldhockey|cricket|golf fahne|bogen pfeil schiessen|angeln fischen|boxen handschuh|judo karate kampfsport|shirt laufen sport|schlittschuh eislaufen|schlitten|ski skifahren|skifahrer ski|snowboard|gewichtheben kraftraum fitness|turnen rad|golfer golf|reiten pferd reiter|schwimmen|surfen wellen|rudern boot|klettern bouldern|mountainbike velo|velofahrer velo rad|pokal sieger|goldmedaille erster|silbermedaille zweiter|bronzemedaille dritter|medaille|orden auszeichnung|schleife band|ticket eintritt|zirkus zelt|theater maske|malen kunst palette atelier|film klappe kino|mikrofon singen|kopfhörer musik|noten musik|klavier keyboard tasten|schlagzeug trommel|saxophon|trompete|gitarre|geige violine|würfel spiel|dart ziel|bowling kegeln|gamen controller spielen|joystick spiel|spielautomat casino|puzzle|teddy bär spielzeug kinderzimmer|drachen fliegen|geschenk|ballon geburtstag|party konfetti popper|konfetti fest|schleife masche",
  "Reisen & Orte": "auto|taxi|geländewagen suv auto|bus|trolleybus|rennauto formel|polizeiauto polizei|krankenwagen ambulanz sanität|feuerwehr feuerwehrauto|lieferwagen bus|lastwagen lkw|sattelschlepper lkw|traktor bauernhof|trottinett scooter|velo fahrrad|roller vespa|motorrad töff|blaulicht alarm|lokomotive dampflok zug|zug bahn|tram|bahnhof zug|flugzeug|abflug start|landung ankunft|rakete|ufo|helikopter|kanu boot|segelboot segelschiff|motorboot|kreuzfahrtschiff schiff|fähre|schiff|anker maritim|tankstelle benzin|ampel|baustelle absperrung|karte landkarte|statue moai|freiheitsstatue new york|turm tokio eiffel|schloss burg|japanisches schloss|stadion|riesenrad chilbi|achterbahn|karussell|brunnen|sonnenschirm strand|strand ferien|insel|berg|berge alpen schnee|fuji berg|vulkan|camping zelt|zelt|haus|haus garten|häuser|verlassenes haus alt|bauen kran baustelle|fabrik|bürogebäude büro|kaufhaus laden|post japan|spital krankenhaus|bank|hotel|laden kiosk shop|schule|hochzeit kirche herz|museum tempel|kirche|moschee|gleise schienen|strasse autobahn|sonnenaufgang|nacht sterne stadt|brücke nacht",
  "Haus & Dinge": "tür eingang|stuhl büro|sofa wohnzimmer|bett schlafzimmer|wc toilette|dusche|badewanne bad|flasche seife lotion|sicherheitsnadel|besen putzen|wäschekorb waschküche|wc papier rolle|seife|schwamm|feuerlöscher|einkaufswagen|schlüssel|alter schlüssel keller|schloss zu abgeschlossen|schloss offen|hammer werkzeug|pickel|werkzeug hammer schraubenschlüssel werkstatt|schraubenschlüssel werkstatt|schraube mutter|zahnrad technik|werkzeugkasten|magnet|leiter|glühbirne licht idee|taschenlampe|kerze|stecker strom|batterie|laptop computer|computer bildschirm büro|drucker|tastatur|maus computer|diskette|cd dvd|handy telefon|telefon anruf|telefon hörer|pager|fax|fernseher tv|radio|mikrofon studio|wecker|uhr|armbanduhr|sanduhr zeit|kamera foto|videokamera film|lupe suchen|teleskop fernrohr|mikroskop labor|satellit antenne|geld sack|kreditkarte|diamant|waage recht anwalt|brief umschlag post|email mail|brief eingang|paket|briefkasten|briefkasten post|bleistift|füller feder|kugelschreiber stift|pinsel malen|farbstift kreide|notiz schreiben|aktenkoffer büro|ordner|kalender datum|stecknadel pin|ort standort pin|büroklammer|schere nähen coiffeur|abfall kübel|bücher bibliothek|buch lesen|lesezeichen|etikette preis|zeitung|doktorhut schule abschluss|krone könig|damenhut hut|zylinder hut|mütze kappe|brille optiker|sonnenbrille|krawatte hemd|tshirt kleider garderobe|hose jeans|schal|handschuhe|mantel jacke|kleid|kimono|badeanzug bikini|bluse|portemonnaie tasche|handtasche|rucksack schule|herrenschuh schuhe|turnschuh schuhe sport|high heels schuhe|sandale schuhe|stiefel schuhe|ring hochzeit schmuck|lippenstift kosmetik|schirm|tablette medikament apotheke|spritze impfen|stethoskop arzt praxis|glocke klingel|rezeption klingel|koffer reisen|vase krug amphore",
  "Zeichen": "herz liebe rot|herz orange|herz gelb|herz grün|herz blau|herz violett|herz schwarz|gebrochenes herz|zwei herzen|herz funkeln|herz wachsend|herz schleife geschenk|frieden peace|kreuz|yin yang|widder sternzeichen|stier sternzeichen|zwillinge sternzeichen|krebs sternzeichen|löwe sternzeichen|jungfrau sternzeichen|waage sternzeichen|skorpion sternzeichen|schütze sternzeichen|steinbock sternzeichen|wassermann sternzeichen|fische sternzeichen|recycling|warnung achtung|kinder fussgänger achtung|zutritt verboten einfahrt|verboten|velo verboten|rauchen verboten rauchverbot|abfall verboten|kein trinkwasser|fussgänger verboten|handy verboten|ab 18|radioaktiv|biogefahr|pfeil oben|pfeil oben rechts|pfeil rechts|pfeil unten rechts|pfeil unten|pfeil unten links|pfeil links|pfeil oben links|pfeil hoch runter|pfeil links rechts|pfeil zurück|pfeil weiter|pfeil kurve oben|pfeil kurve unten|pfeile kreis neu laden|pfeile tauschen|zurück|ende|on an|bald|oben top|rollstuhl behindert iv|herren wc männer toilette|damen wc frauen toilette|wc toilette herren damen|wickeln baby wickelraum|wc toilette|parkplatz parking|passkontrolle|gepäck|schliessfach gepäck|info information|ok|sos hilfe notfall|nein kreuz x|kreis ring|ausrufezeichen|fragezeichen|haken erledigt|haken kästchen|haken häkchen|plus|minus|geteilt division|mal kreuz|dollar geld|copyright|registriert marke|trademark|helligkeit dunkel|helligkeit hell|wlan empfang signal|vibration handy|handy aus|note musik|noten musik|schlafen zzz|wut ärger|sprechblase|gedankenblase|pik karten|kreuz karten|herz karten|karo karten|joker karten|mahjong|lilie|dreizack|namensschild|anfänger|punkt schwarz kreis|punkt weiss kreis|punkt rot|punkt blau|quadrat schwarz|quadrat weiss|raute orange|raute blau|dreieck oben|dreieck unten|raute punkt|knopf rund",
};
const ALTE_NAMEN = {"haus": "haus heim zuhause", "herz": "herz liebe", "stern": "stern", "pfote": "pfote tatze hund katze", "brief": "brief umschlag post briefkasten", "telefon": "telefon anruf", "wc": "wc toilette herren damen", "rauchverbot": "rauchen verboten", "pfeil": "pfeil richtung", "blume": "blume", "schneeflocke": "schneeflocke winter", "baby": "baby kind"};
const WOERTER = new Map([...Object.entries(ALTE_NAMEN),
  ...EMOJI.flatMap(([titel, zeichen]) => { const n = NAMEN[titel].split('|'); return [...zeichen].map((z, i) => ['e:' + z, n[i]]); })]);
const gross = w => ['wc', 'sos', 'ok'].includes(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1);
export const symbolName = name => SYMBOLE.find(s => s[0] === name)?.[1] ?? (WOERTER.has(name) ? gross(WOERTER.get(name).split(' ')[0]) : 'ohne');
const schlicht = t => t.toLowerCase().replace(/ä|ae/g, 'a').replace(/ö|oe/g, 'o').replace(/ü|ue/g, 'u').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function suche(text) {
  const gesucht = schlicht(text).split(/\s+/).filter(Boolean);
  if (!gesucht.length) return [];
  const treffer = [];
  for (const [name, woerter] of WOERTER) {
    const teile = schlicht(woerter).split(' ');
    if (!gesucht.every(g => teile.some(w => w.includes(g)))) continue;
    treffer.push([name, teile[0].startsWith(gesucht[0]) ? 0 : gesucht.every(g => teile.some(w => w.startsWith(g))) ? 1 : 2]);
  }
  return treffer.sort((a, b) => a[1] - b[1]).map(t => t[0]);
}

let emojiSchrift = null;
export async function ladeSymbole() { emojiSchrift = await ladeSchrift('NotoEmoji'); }

function emojiPfade(zeichen) {
  const g = emojiSchrift?.charToGlyph(zeichen);
  if (!g?.index) return [];
  const roh = vereine(zuege(g, 0, 1000), null);
  if (!roh.length) return [];
  const m = grenzen(roh), k = 20 / Math.max(m.y1 - m.y0, (m.x1 - m.x0) / 1.3), cx = (m.x0 + m.x1) / 2, cy = (m.y0 + m.y1) / 2;
  return versetze(versetze(roh.map(p => p.map(q => P((q.X / S - cx) * k, (q.Y / S - cy) * k))), 0.07), -0.03);
}

export function symbolPfade(name) {
  if (name.startsWith('e:')) return emojiPfade(name.slice(2));
  if (!ZEICHNUNG[name]) return [];
  const roh = ZEICHNUNG[name](), m = grenzen(roh), k = 20 / (m.y1 - m.y0), cx = (m.x0 + m.x1) / 2, cy = (m.y0 + m.y1) / 2;
  return versetze(roh.map(p => p.map(q => P((q.X / S - cx) * k, -(q.Y / S - cy) * k))).map(p => p.reverse()), 0);
}
