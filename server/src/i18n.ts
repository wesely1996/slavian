// Server-side text localization for notices (docs/localization.md).
//
// The game data and the client UI live in the gettext catalogs; notices are
// built on the server at event time, so they carry their English template and
// the values to fill in, and are rendered in the recipient's language here.
//
// English is the source text. A translation map holds the Serbian versions of
// the notice templates; the same rendered text is stored in the inbox and sent
// by push, so a player sees one language everywhere. Everything else a notice
// carries from the game data (stories, quests, techs, names, threat levels) is
// already translated in the client's gettext catalog, which serves as the
// fallback, both for templates and for the values filled into them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Language = string;

const CATALOGS: Record<string, string> = {
	sr: fileURLToPath(new URL('../../client/i18n/sr_Latn.po', import.meta.url)),
};

const SERBIAN: Record<string, string> = {
	// Seasons (data/seasons.json).
	'Spring has come': 'Stiglo je proleće',
	'The thaw: the land wakes, and every front stirs alike.': 'Otapanje: zemlja se budi, a svi frontovi se podjednako komešaju.',
	'Summer has come': 'Stiglo je leto',
	"The fields ripen: twice the grain. The steppe riders ride twice as often; the Order's armies, slow in the heat, half as often.": 'Polja zru: dvostruko više žita. Stepski jahači jašu dvostruko češće; vojske Reda, spore po vrućini, upola ređe.',
	'Autumn has come': 'Stigla je jesen',
	'The harvest is in and the ground is firm: every soldier holds 20% better. The Order marches half as often again; the nomads go home to winter.': 'Žetva je završena i tlo je čvrsto: svaki vojnik se drži 20% bolje. Red maršira još upola češće; nomadi odlaze kući da prezime.',
	'Winter has come': 'Stigla je zima',
	'The long spring has ended': 'Dugo proleće je prošlo',
	'The seasons have begun to turn with the arrival of summer.': 'Godišnja doba su počela da se smenjuju: stiglo je leto.',
	'Snow on the fields: no grain at all, the stores must last. The Monsters of the North come twice as often.': 'Sneg na poljima: nimalo žita, zalihe moraju da potraju. Čudovišta sa Severa dolaze dvostruko češće.',
	// Wave warnings
	'A horde is coming to {village}': 'Horda dolazi u {village}',
	'A horde turns on {village}': 'Horda se okreće ka {village}',
	'The {threat} {front} horde has changed its road and now marches on {village}. It arrives in about {hours} hours.':
		'Promena puta: {threat} horda sa {front} sada kreće na {village}. Stiže za oko {hours} h.',
	'The {threat} {front} horde has changed its road and now marches on {village}. It arrives in about an hour.':
		'Promena puta: {threat} horda sa {front} sada kreće na {village}. Stiže za oko sat vremena.',
	'The {threat} {front} horde has changed its road and now marches on {village}. It arrives within the hour.':
		'Promena puta: {threat} horda sa {front} sada kreće na {village}. Stiže za manje od sat vremena.',
	'The {threat} {front} horde arrives in about {hours} hours. Check the garrison and its stance.':
		'Dolazi {threat} horda sa {front}, za oko {hours} h. Proveri posadu i njen stav.',
	'The {threat} {front} horde arrives in about an hour. Check the garrison and its stance.':
		'Dolazi {threat} horda sa {front}, za oko sat vremena. Proveri posadu i njen stav.',
	'The {threat} {front} horde arrives within the hour. Check the garrison and its stance.':
		'Dolazi {threat} horda sa {front}, za manje od sat vremena. Proveri posadu i njen stav.',
	'Today in {world}': 'Danas u svetu {world}',
	// Battles
	'{village} is under attack': '{village} je napadnuto',
	'A horde of {enemy} is fighting your garrison of {defenders}.': 'Horda od {enemy} se bori protiv tvoje posade od {defenders}.',
	'{village} was raided': '{village} je opljačkano',
	'The horde carried off {loot} resources after {rounds} rounds.': 'Horda je odnela {loot} resursa posle {rounds} rundi.',
	'{village} is being razed': '{village} se razara',
	'The horde broke the defenders after {rounds} rounds and is burning the village.': 'Horda je slomila branioce posle {rounds} rundi i pali selo.',
	'{village} held': '{village} se održalo',
	'The horde was beaten after {rounds} rounds.': 'Horda je pobeđena posle {rounds} rundi.',
	'The horde was beaten after {rounds} rounds; the hospital and shamans saved {healed} of the fallen.': 'Horda je pobeđena posle {rounds} rundi; bolnica i šamani su spasli {healed} palih.',
	// Field battles
	'A horde ran into your army at ({q}, {r})': 'Horda je naletela na tvoju vojsku na ({q}, {r})',
	'{enemy} against {defenders}.': '{enemy} protiv {defenders}.',
	'{enemy} against {defenders}, with {ground}.': '{enemy} protiv {defenders}, uz {ground}.',
	'The Holy City held': 'Sveti grad se održao',
	'The Holy City was struck': 'Sveti grad je udaren',
	'The horde was beaten at its walls after {rounds} rounds.': 'Horda je pobeđena kod njegovih zidina posle {rounds} rundi.',
	'Its Sanctity fell to {sanctity}.': 'Njegova svetost je pala na {sanctity}.',
	'Your army held ({q}, {r})': 'Tvoja vojska se održala na ({q}, {r})',
	'Your fort at ({q}, {r}) held': 'Tvoja utvrda na ({q}, {r}) je odolela',
	'A horde got past your fort at ({q}, {r})': 'Horda je prošla pored tvoje utvrde na ({q}, {r})',
	'A horde attacks your fort at ({q}, {r})': 'Horda napada tvoju utvrdu na ({q}, {r})',
	'{enemy} against its {defenders} defenders.': '{enemy} protiv njenih {defenders} branilaca.',
	'Your army fell back from ({q}, {r})': 'Tvoja vojska se povukla sa ({q}, {r})',
	'The horde marches on, {rounds} rounds late.': 'Horda nastavlja dalje, {rounds} rundi zakašnjela.',
	// Camps and lairs
	'Your army cleared the {where}': 'Tvoja vojska je očistila {where}',
	'Your army was driven off from the {where}': 'Tvoja vojska je odbijena od {where}',
	'A caravan from {village} was ambushed': 'Karavan iz {village} je upao u zasedu',
	'A caravan from {village} beat off an ambush': 'Karavan iz {village} je odbio zasedu',
	'Bandits took the fort at ({q}, {r})': 'Razbojnici su zauzeli utvrdu na ({q}, {r})',
	'Your mercenaries left {village}': 'Plaćenici su napustili {village}',
	'Its grain ran out, so {count} mercenaries walked off; some of them made a bandit camp nearby.': 'Ponestalo mu je žita, pa je {count} plaćenika otišlo; neki od njih su podigli razbojnički logor u blizini.',
	'Its grain ran out, so {count} mercenaries walked off.': 'Ponestalo mu je žita, pa je {count} plaćenika otišlo.',
	'Its grain ran out and no army held it; now it is their camp. Send an army to clear it.': 'Ponestalo joj je žita i nijedna vojska je nije držala; sada je njihov logor. Pošalji vojsku da ga očisti.',
	'Monsters made a lair at ({q}, {r})': 'Čudovišta su napravila jazbinu na ({q}, {r})',
	'Raiders made camp at ({q}, {r})': 'Pljačkaši su se utaborili na ({q}, {r})',
	'{count} survivors of wave {wave} settled there.': '{count} preživelih iz talasa {wave} se tu nastanilo.',
	'{village} was razed': '{village} je razoreno',
	// Player against player (armies.json pvp)
	'{village} held against {player}': '{village} se održalo protiv igrača {player}',
	'{village} was razed by {player}': '{village} je razorio igrač {player}',
	'{village} was plundered by {player}': '{village} je opljačkao igrač {player}',
	"{player}'s army of {attackers} was beaten off; {kills} of them fell.": 'Vojska igrača {player} od {attackers} je odbijena; palo ih je {kills}.',
	"{player}'s army broke the defenders and burned the village.": 'Vojska igrača {player} je slomila branioce i spalila selo.',
	"{player}'s army broke the defenders and carried off {loot} resources.": 'Vojska igrača {player} je slomila branioce i odnela {loot} resursa.',
	'Your army was beaten at {village}': 'Tvoja vojska je poražena kod {village}',
	'Your army razed {village}': 'Tvoja vojska je razorila {village}',
	'Your army plundered {village}': 'Tvoja vojska je opljačkala {village}',
	'{kills} of the defenders fell; the rest held.': 'Palo je {kills} branilaca; ostali su izdržali.',
	'The village lies in ruins.': 'Selo leži u ruševinama.',
	'Only ruins are left. Rebuild them, or start over from what remains.': 'Ostale su samo ruševine. Obnovi ih, ili počni iznova od onoga što je ostalo.',
	'A refuge by the Holy City': 'Utočište kod Svetog grada',
	'{camp} takes in your people at ({q}, {r}).': '{camp} prima tvoje ljude na ({q}, {r}).',
	'A horde is at the Holy City': 'Horda je kod Svetog grada',
	'{enemy} of them against its guard of {defenders}.': '{enemy} njih protiv njegove straže od {defenders}.',
	'{village} stands again': '{village} ponovo stoji',
	'Its fields and buildings are rebuilt as they were.': 'Njegove njive i građevine su obnovljene kao što su bile.',
	// Outposts, caravans, settlers, research, heroes, leaders
	'A horde burned an outpost of {village}': 'Horda je spalila ispostavu sela {village}',
	'A caravan from {sender} reached {village}': 'Karavan od {sender} je stigao u {village}',
	'It brought {amount} resources.': 'Doneo je {amount} resursa.',
	'Your notoriety grows to {notoriety}': 'Tvoja zloglasnost raste na {notoriety}',
	"Attacking other players makes you notorious. Your Markets give {market}% less; from {refused}, other players won't trade with your merchants; hordes seek out your villages the more. It fades by 1 every {hours} game hours.": 'Napadi na druge igrače čine te zloglasnim. Tvoje pijace daju {market}% manje; od {refused}, drugi igrači neće trgovati s tvojim trgovcima; horde više traže tvoja sela. Opada za 1 svakih {hours} sati igre.',
	"{player}'s notoriety grows to {notoriety}": 'Zloglasnost igrača {player} raste na {notoriety}',
	'Hordes seek out their villages the more, and the Markets deal with them less kindly.': 'Horde više traže njihova sela, a pijace s njima posluju manje blagonaklono.',
	"The stronghold's secrets": 'Tajne tvrđave',
	"{player}'s army came home from sacking an enemy stronghold with the secrets of its best warriors. Everyone may now train {units} (with their buildings' research).": 'Vojska igrača {player} vratila se iz pljačke neprijateljske tvrđave s tajnama njenih najboljih ratnika. Sada svi mogu da obučavaju {units} (uz istraživanje njihovih građevina).',
	'A caretaker runs your villages': 'Upravitelj vodi tvoja sela',
	"You haven't come by for {hours} hours, so a caretaker keeps your villages growing and defended until you are back.": 'Nisi navratio {hours} sati, pa upravitelj čuva tvoja sela da rastu i budu branjena dok se ne vratiš.',
	'{player} is away': '{player} je odsutan',
	'A caretaker runs their villages until they are back.': 'Upravitelj vodi njihova sela dok se ne vrate.',
	'Welcome back: a caretaker ran your villages': 'Dobro došao nazad: upravitelj je vodio tvoja sela',
	'You were away {hours} hours, so a caretaker looked after your villages to keep them growing and defended. While you were gone it queued {builds} builds, claimed {outposts} outposts, trained {trained} soldiers and rebuilt {rebuilt} villages. You are in charge again.': 'Bio si odsutan {hours} sati, pa je upravitelj pazio na tvoja sela da rastu i budu branjena. Dok te nije bilo, pokrenuo je {builds} gradnji, zauzeo {outposts} ispostava, obučio {trained} vojnika i obnovio {rebuilt} sela. Sada ponovo ti upravljaš.',
	'An army set out from {village}': 'Vojska je krenula iz {village}',
	'It marches as you ordered.': 'Maršira kako si naredio.',
	'An army could not set out from {village}': 'Vojska nije mogla da krene iz {village}',
	"Mokosh's mercy": 'Mokošina milost',
	'You came late to the fight, and Mokosh watches over you: for {hours} game hours your villages produce {production}% more and build and train {speed}% faster.': 'Stigao si kasno u borbu, a Mokoš bdi nad tobom: {hours} sati igre tvoja sela proizvode {production}% više i grade i obučavaju {speed}% brže.',
	'Your villages are ashes, and Mokosh watches over you: for {hours} game hours your villages produce {production}% more and build and train {speed}% faster.': 'Tvoja sela su pepeo, a Mokoš bdi nad tobom: {hours} sati igre tvoja sela proizvode {production}% više i grade i obučavaju {speed}% brže.',
	"Mokosh's mercy has passed": 'Mokošina milost je prošla',
	'Your villages stand on their own again.': 'Tvoja sela ponovo stoje sama.',
	'Merchants from {sender} traded at {village}': 'Trgovci iz {sender} trgovali su u {village}',
	'Their trade left {amount} resources.': 'Njihova trgovina je ostavila {amount} resursa.',
	'Settlers turned back from ({q}, {r})': 'Doseljenici su se vratili sa ({q}, {r})',
	'They are walking home to {home}.': 'Vraćaju se peške kući u {home}.',
	'{name} founded': '{name} je osnovano',
	'Your settlers built a new village.': 'Tvoji doseljenici su sagradili novo selo.',
	'The scholars take up {tech}': 'Učenjaci počinju {tech}',
	"For the group's goals. Its resources are gathered now: from the share of production each of you gives, and whatever you send.": 'Za ciljeve grupe. Njeni resursi se sada skupljaju: iz dela proizvodnje koji svako od vas daje i onoga što pošaljete.',
	'{tech} researched': '{tech} je istraženo',
	// A campaign beyond the edge, home
	'The campaign against the {faction} is over': 'Pohod protiv: {faction} je završen',
	'{won} of {battles} battles won; {loot} resources brought home. The full report is in the Raid tab.': 'Dobijeno {won} od {battles} bitaka; doneto kući {loot} resursa. Ceo izveštaj je u kartici Pohod.',
	// A burnt camp
	'The camp at ({q}, {r}) burns': 'Logor kod ({q}, {r}) gori',
	'{count} of them flee the flames and march on the villages.': '{count} njih beži od plamena i maršira na sela.',
	// The Blacksmith
	'The Blacksmith finished: {unit}, {line} {level}': 'Kovačnica je završila: {unit}, {line} {level}',
	'{line} for every {unit} of yours: +{share}% from now on.': '{line} za svakog tvog: {unit}, +{share}% od sada.',
	'{line} for every {unit} of yours from now on.': '{line} za svakog tvog: {unit}, od sada.',
	'{name} is wounded': '{name} je ranjen',
	'Back on their feet in a few hours.': 'Na nogama za nekoliko sati.',
	'{name} reached level {level}': '{name} je stigao do nivoa {level}',
	// Field armies
	'An army from {village} starved': 'Vojska iz sela {village} je umrla od gladi',
	'With no food left it scattered; none of them will come back.': 'Bez hrane se razbežala; niko od njih se neće vratiti.',
	'An army from {village} fell through the ice': 'Vojska iz sela {village} je propala kroz led',
	'The lake gave way under all {units} of them; none came back.': 'Jezero je popustilo pod svih {units}; niko se nije vratio.',
	'A horde fell through the ice': 'Horda je propala kroz led',
	'{units} of the {front} drowned crossing a frozen lake.': '{units} sa {front} se udavilo prelazeći zaleđeno jezero.',
	'Another horde joins the battle at ({q}, {r})': 'Još jedna horda se pridružuje bici na ({q}, {r})',
	'{enemy} more from the {front} fight alongside the horde already there.': 'Još {enemy} sa {front} bori se uz hordu koja je već tamo.',
	'Achievement: {name}': 'Dostignuće: {name}',
	// Generals
	'{name} answers your call': '{name} se odaziva tvom pozivu',
	'A new general stands ready.': 'Novi general je spreman.',
	'{name} fell in battle': '{name} je pao u bici',
	"Recruit another at a Hero's Hall.": 'Unajmi drugog u Dvorani junaka.',
	'The troops they lead fight a little harder.': 'Trupe koje predvodi bore se malo žešće.',
	// Hero quests
	'{name} is back from: {quest}': '{name} se vratio sa zadatka: {quest}',
	'Gear from {sender} for {name}': 'Oprema iz {sender} za {name}',
	'The {faction} will strike back': '{faction} će uzvratiti',
	'Your raid will be avenged: a horde of the {faction} sets out with the next horde against {village}.': 'Tvoj pohod biće osvećen: horda ({faction}) kreće sa sledećom hordom na {village}.',
	'A caravan brought {items} for your hero.': 'Karavan je doneo {items} za tvog junaka.',
	'{name} took the {item}': '{name} je uzeo: {item}',
	'The enemy hero carried a blessed item.': 'Neprijateljski junak je nosio blagosloveni predmet.',
	'The {item} went to the armory': 'Predmet {item} je otišao u oružarnicu',
	'The enemy hero carried a blessed item; it waits in the Holy City for any hero to fetch.': 'Neprijateljski junak je nosio blagosloveni predmet; čeka u Svetom gradu da ga bilo koji junak preuzme.',
	'{name} came back wounded from: {quest}': '{name} se vratio ranjen sa zadatka: {quest}',
	'It came to nothing, but {name} learned from it: {share}% of the XP.': 'Nije uspelo, ali je {name} ipak nešto naučio: {share}% iskustva.',
	'Failed, but brought back {share}% of it: {wood} wood, {stone} stone, {grain} grain and {iron} iron.': 'Nije uspelo, ali je doneo {share}% plena: {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'Kept vigil under the oak, and came back wiser.': 'Bdeo je pod hrastom i vratio se mudriji.',
	'{name} has done: {quest}': '{name} je izvršio zadatak: {quest}',
	'The army quest is done: {xp} XP for {name}.': 'Pohod je završen: {xp} iskustva za {name}.',
	'{name} failed: {quest}': '{name} nije uspeo: {quest}',
	'The army did not get there in time, and the chance is gone.': 'Vojska nije stigla na vreme, i prilika je propala.',
	'The road lay empty: that horde had already set out.': 'Put je bio prazan: ta horda je već krenula.',
	'The next horde from the {front} sets out {minutes} minutes later, hating you the more: +{hatred}% attack and defense.':
		'Sledeća horda sa {front} kreće {minutes} minuta kasnije, i mrzi vas još više: +{hatred}% napada i odbrane.',
	"That horde had already set out; the hero saw only its dust.": 'Ta horda je već krenula; junak je video samo njenu prašinu.',
	'A full report on the next horde from the {front} is in the threats panel.': 'Potpun izveštaj o sledećoj hordi sa {front} je u panelu pretnji.',
	'Brought back {wood} wood, {stone} stone, {grain} grain and {iron} iron.': 'Doneo je {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'The hoard had been dug up already.': 'Blago je već bilo iskopano.',
	'Found the {item}.': 'Pronašao je: {item}.',
	'Someone had been there first.': 'Neko je već bio tamo.',
	'Searched the {site}.': 'Pretražio je: {site}.',
	'A new skill point to spend.': 'Novi poen veštine za trošenje.',
	'{leader} has fallen': '{leader} je pao',
	'{leader} was slain': '{leader} je ubijen',
	"Assassins from {village} killed {leader} in the horde's camp. Another will rise to take their place.":
		'Ubice iz {village} ubile su {leader} u logoru horde. Drugi će se podići na njegovo mesto.',
	'{leader} died with the last of the horde after {battles} battles. Another will rise to take their place.':
		'{leader} je umro sa poslednjim delom horde posle {battles} bitaka. Drugi će ustati na njegovo mesto.',
	'{leader} grows stronger': '{leader} jača',
	'{leader} is now level {level}.': '{leader} je sada nivo {level}.',
	// Bridge and the run
	'Raising {stage}': 'Podizanje: {stage}',
	'{place} rises': '{place} se uzdiže',
	'{story} It is marked on the map at ({q}, {r}).': '{story} Obeleženo je na mapi na ({q}, {r}).',
	'{place} gather': '{place} se okupljaju',
	'{story}': '{story}',
	'Nav strikes at the builders': 'Nav udara na graditelje',
	'While {stage} is raised, a band sets out against every village of the group.': 'Dok se {stage} podiže, na svako selo družine kreće po jedan odred.',
	'Everything it needs is in place; the builders are at work.': 'Sve što je potrebno je na mestu; graditelji rade.',
	'{stage}: {quest}': '{stage}: {quest}',
	'{name} stands': '{name} stoji',
	'The Kalinov Bridge is whole. Ritual Night is coming.': 'Kalinov most je ceo. Obredna noć dolazi.',
	'A lair in the woods': 'Jazbina u šumi',
	'A forgotten ruin': 'Zaboravljena ruševina',
	// Buildings, delegation, onboarding
	'{building} level {level} in {village}': '{building} nivo {level} u {village}',
	'Finished. Your build queue may have room for more.': 'Završeno. Tvoj red gradnje možda ima mesta za još.',
	'Finished.': 'Završeno.',
	'{name} handed you their villages': '{name} ti je predao svoja sela',
	'{name} left the world': '{name} je napustio svet',
	'Their villages went to your teammates.': 'Njegova sela su pripala tvojim saigračima.',
	'You now command one of their villages.': 'Sada zapovedaš jednim od njegovih sela.',
	'You now command {count} of their villages.': 'Sada zapovedaš sa {count} njegovih sela.',
	'Command them as your own for {days} days. Everything you do is noted for them.':
		'Upravljaj njima kao svojim {days} dana. Sve što uradiš je zabeleženo za njih.',
	'{name} took their villages back': '{name} je vratio svoja sela',
	'{name} handed your villages back': '{name} ti je vratio sela',
	'The hand-over has ended.': 'Predaja je završena.',
	'Done: {step}': 'Završeno: {step}',
	'Claim its reward from the quest card.': 'Preuzmi nagradu sa kartice zadataka.',
	// Raids that also lost building work, camps, fieldworks and outposts
	'The horde carried off {loot} resources after {rounds} rounds. The work on {buildings} building was lost.':
		'Horda je odnela {loot} resursa posle {rounds} rundi. Radovi na {buildings} građevini su izgubljeni.',
	'The horde carried off {loot} resources after {rounds} rounds. The work on {buildings} buildings was lost.':
		'Horda je odnela {loot} resursa posle {rounds} rundi. Radovi na {buildings} građevinama su izgubljeni.',
	'It carries home {loot} resources.': 'Kući nosi {loot} resursa.',
	"It sends home {loot} resources, and a Svarog's Ember for the group.": 'Kući šalje {loot} resursa, i Svarogov žar za družinu.',
	'It sends home {loot} resources.': 'Kući šalje {loot} resursa.',
	'{kills} of them fell; {defenders} still hold it.': '{kills} njih je palo; {defenders} ga još drži.',
	'Its escort drove off the {enemy} at ({q}, {r}).': 'Njegova pratnja je oterala {enemy} na ({q}, {r}).',
	'It lost {lost} of its load near ({q}, {r}).': 'Izgubio je {lost} svog tereta blizu ({q}, {r}).',
	'A bridge stands near {village}': 'Most stoji blizu {village}',
	'The land near {village} is reshaped': 'Zemlja kod {village} je preoblikovana',
	'The work at ({q}, {r}) is done.': 'Posao na ({q}, {r}) je završen.',
	'Fire burned an outpost of {village}': 'Vatra je spalila ispostavu sela {village}',
	'Fire burned your stronghold at ({q}, {r})': 'Vatra je spalila tvoje uporište na ({q}, {r})',
	'Nothing is left of it, nor of its grain.': 'Ništa od njega nije ostalo, ni od njegovog žita.',
	'Roads now cross the river between ({aq}, {ar}) and ({bq}, {br}), for friend and foe alike.':
		'Putevi sada prelaze reku između ({aq}, {ar}) i ({bq}, {br}), za prijatelja i neprijatelja.',
	'Camp at ({q}, {r}) finished': 'Logor na ({q}, {r}) je završen',
	'{building} level {level} in the fort at ({q}, {r})': '{building} nivo {level} u utvrdi na ({q}, {r})',
	'The fort can build again.': 'Utvrda može ponovo da gradi.',
	'Armies holding it are quartered there; raise its Keep to a Fort for its first wall.': 'Vojske koje ga drže tamo su na konaku; podigni mu Kulu do Utvrde za prvi bedem.',
	'The outpost at ({q}, {r}) is down to level {level}.': 'Ispostava na ({q}, {r}) je spala na nivo {level}.',
	'The outpost at ({q}, {r}) lies in ruins.': 'Ispostava na ({q}, {r}) leži u ruševinama.',
	'The outpost at ({q}, {r}) is down to level {level}; its supplies feed the horde.': 'Ispostava na ({q}, {r}) je spala na nivo {level}; njene zalihe hrane hordu.',
	'The outpost at ({q}, {r}) lies in ruins; its supplies feed the horde.': 'Ispostava na ({q}, {r}) leži u ruševinama; njene zalihe hrane hordu.',
	'{player} joined the run': '{player} se pridružio pohodu',
	'They founded {village} at ({q}, {r}).': 'Osnovao je {village} na ({q}, {r}).',
	'Scouts from {village} found a forgotten ruin': 'Izviđači iz sela {village} našli su zaboravljenu ruševinu',
	'A {site} lies at ({q}, {r}). Send an army to explore it.': '{site} leži na ({q}, {r}). Pošalji vojsku da je istraži.',
	'Scouts from {village} found no ruins': 'Izviđači iz sela {village} nisu našli ruševine',
	'They searched the land around it and came back empty-handed.': 'Pretražili su zemlju oko njega i vratili se praznih ruku.',
	'A horde broke down your gatehouse': 'Horda je razbila vašu kapiju',
	'Enemy scouts spotted your army at ({q}, {r})': 'Neprijateljski izviđači uočili su vašu vojsku na ({q}, {r})',
	'{bands} war band(s) of the {faction} march on it.': '{bands} ratnih družina ({faction}) kreće na nju.',
	'Your army beat off a war band at ({q}, {r})': 'Vaša vojska je odbila ratnu družinu na ({q}, {r})',
	'A war band mauled your army at ({q}, {r})': 'Ratna družina je izmrcvarila vašu vojsku na ({q}, {r})',
	'{kills} of them fell, {lost} of ours.': 'Palo je {kills} njihovih i {lost} naših.',
	'A horde tore down your wall': 'Horda je srušila vaš zid',
	'Between ({aq}, {ar}) and ({bq}, {br}).': 'Između ({aq}, {ar}) i ({bq}, {br}).',
	// Bridge, settlers, sites, delegation
	'Next: {stage}.': 'Sledeće: {stage}.',
	'The builders send {wood} wood, {stone} stone, {grain} grain and {iron} iron, and the {blessing} is on every village of the group. Next: {stage}.': 'Graditelji šalju {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa, a {blessing} je nad svakim selom grupe. Sledeće: {stage}.',
	'Beasts of the North have made a lair by the road their last horde took. {stage} needs it cleared.':
		'Zveri Severa su napravile jazbinu kraj puta kojim je išla njihova poslednja horda. {stage} zahteva da se očisti.',
	'The builders of {stage} remember a ruin nobody has searched yet. It is marked on the map.':
		'Graditelji faze {stage} pamte ruševinu koju još niko nije pretražio. Označena je na mapi.',
	'{problem}. They are walking home to {home}.': '{problem}. Vraćaju se peške kući u {home}.',
	'Guardians drove your army from the {where}': 'Čuvari su oterali tvoju vojsku od {where}',
	'The horde had already set out': 'Horda je već krenula',
	'Your army found its encampment empty and turns for home.': 'Tvoja vojska je zatekla prazan logor i vraća se kući.',
	'Your army broke the horde in its encampment': 'Tvoja vojska je razbila hordu u njenom logoru',
	"Your army was thrown back from the horde's encampment": 'Tvoja vojska je odbijena od logora horde',
	'{kills} of the horde fell before it set out, {lost} of ours. The next horde hates us the more for it.': 'Palo je {kills} iz horde pre nego što je krenula, a {lost} naših. Sledeća horda nas zbog toga još više mrzi.',
	'Your raid sacked the {name}': 'Tvoj pohod je opljačkao {name}',
	'Your raid stormed the walls of the {name}': 'Tvoj pohod je jurišem zauzeo zidine {name}',
	'Your raid was beaten at the walls of the {name}': 'Tvoj pohod je poražen pod zidinama {name}',
	'Your army stormed the walls of the {name}': 'Tvoja vojska je jurišem zauzela zidine {name}',
	'Your army was beaten at the walls of the {name}': 'Tvoja vojska je poražena pod zidinama {name}',
	'What is left of it stands outside the walls at ({q}, {r}).': 'Ono što je od nje ostalo stoji pred zidinama na ({q}, {r}).',
	'{kills} of the enemy fell, and {champion} with them.{ember}': 'Palo je {kills} neprijatelja, a s njima i {champion}.{ember}',
	'{kills} of the enemy fell behind their walls.': 'Palo je {kills} neprijatelja iza svojih zidina.',
	'It comes home with what is left.': 'Vraća se kući sa onim što je ostalo.',
	" They found a Svarog's Ember.": ' Našli su Svarogov žar.',
	'Your raid won the battle of the {name}': 'Tvoj pohod je dobio bitku kod {name}',
	'Your raid was beaten at the {name}': 'Tvoj pohod je poražen kod {name}',
	'It comes home with {loot} resources{found}.': 'Vraća se kući sa {loot} resursa{found}.',
	'{kills} of the enemy fell; it carries {loot} resources{found} and marches on.': '{kills} neprijatelja je palo; nosi {loot} resursa{found} i ide dalje.',
	'It turns for home with {loot} resources; {lost} of its men fell.': 'Vraća se kući sa {loot} resursa; {lost} njegovih ljudi je palo.',
	'{kills} of them fell; {remaining} still watch it.': '{kills} njih je palo; {remaining} još čuvaju.',
	'The {name} at ({q}, {r}) gave up {find}': '{name} na ({q}, {r}) dao je {find}',
	'Explored and done.': 'Istraženo i završeno.',
	'Command them as your own for {days} day. Everything you do is noted for them.':
		'Upravljaj njima kao svojim {days} dan. Sve što uradiš je zabeleženo za njih.',
	'Ritual Night': 'Obredna noć',
	'{work} level {level} in the Holy City': '{work} nivo {level} u Svetom gradu',
	'The work is done.': 'Delo je završeno.',
	"The sacred fire burns higher: the Holy City's Sanctity is {sanctity}.": 'Sveta vatra gori jače: svetost Svetog grada je {sanctity}.',
	'{enemy} of them against its guard of {defenders}. The temple towers struck down {struck} before they reached the walls.': '{enemy} njih protiv njegove straže od {defenders}. Hramovne kule su oborile {struck} pre nego što su stigli do zidina.',
	'{god} watches over this run': '{god} bdi nad ovim pohodom',
	'{blessing}: {story}': '{blessing}: {story}',
	'The hour of the rite is set': 'Čas obreda je određen',
	'{player} has set the hour: Ritual Night begins in about {hours} hours.': 'Čas je odredio igrač {player}: Obredna noć počinje za oko {hours} h.',
	'The Avatar walks again': 'Avatar ponovo hoda',
	'The Black God remembers the flesh it wore. The Avatar of Černobog walks at the head of the {front} great host.': 'Crni bog se seća tela koje je nosio. Avatar Černoboga hoda na čelu velike vojske sa {front}.',
	'Broken before dawn': 'Slomljeni pre zore',
	'The great host of the {fronts} was broken in the night: nothing more comes from there.': 'Velika vojska sa {fronts} slomljena je u noći: odande više ništa ne dolazi.',
	'{omen} The bridge: {standing} of {stages} stages stand.': '{omen} Most: stoji {standing} od {stages} faza.',
	'The Kalinov Bridge is whole under the Black Moon. Hold the night, and the road from Nav is shut for good.': 'Kalinov most je ceo pod Crnim mesecom. Održi noć, i put iz Navi je zatvoren zauvek.',
	// Values filled into the templates above.
	north: 'severa',
	east: 'istoka',
	south: 'juga',
	west: 'zapada',
	beasts: 'zveri',
	bandits: 'razbojnike',
	site: 'nalazište',
	'your village': 'tvoje selo',
	'an ambush': 'zasedu',
	'a choke point': 'tesnac',
	'a fort': 'utvrdu',
	'Captives are held at ({q}, {r})': 'Zarobljenici su zatočeni na ({q}, {r})',
	'Clear the camp to free them before they are taken away, for a bounty of at least {bounty} resources. If they are taken, the next horde from the {front} hates you the more.':
		'Očisti logor da ih oslobodiš pre nego što ih odvedu, za nagradu od najmanje {bounty} resursa. Ako ih odvedu, sledeća horda sa {front} mrzi vas još više.',
	'A forbidding ruin rises at ({q}, {r})': 'Zlokobna ruševina izranja na ({q}, {r})',
	'Strong guardians watch it, and rich finds lie within, for a while. Searching it brings a bounty of at least {bounty} resources; left alone, it rouses the next horde from the {front}.':
		'Čuvaju je snažni čuvari, a unutra leže bogati nalazi, još neko vreme. Pretraga donosi nagradu od najmanje {bounty} resursa; ostavljena na miru, razjaruje sledeću hordu sa {front}.',
	'Boatwrights wait at ({q}, {r})': 'Brodograditelji čekaju na ({q}, {r})',
	'Send them resources from your villages, and they build a boat that carries armies and caravans fast along the river, with a bounty of at least {bounty} resources for everyone. If nobody does, the next horde from the {front} hates you the more.':
		'Pošalji im resurse iz svojih sela, i sagradiće čamac koji brzo nosi vojske i karavane niz reku, uz nagradu od najmanje {bounty} resursa za svakoga. Ako niko ne pošalje, sledeća horda sa {front} mrzi vas još više.',
	'The boat at ({q}, {r}) is begun': 'Čamac na ({q}, {r}) je započet',
	'Raiders will come every {every} hours until it is done; armies standing there fight them.': 'Pljačkaši će dolaziti svakih {every} sati dok ne bude gotov; vojske koje stoje tamo bore se s njima.',
	'Raiders burned work at the shipyard at ({q}, {r})': 'Pljačkaši su spalili deo posla u brodogradilištu na ({q}, {r})',
	'The boat is set back {hours} hours. Burned {burns} times of {most}: at {most} the boatwrights give up. Armies standing there fight the next raiders.': 'Čamac kasni {hours} sati. Spaljen {burns} puta od {most}: na {most} brodograditelji odustaju. Vojske koje stoje tamo bore se sa sledećim pljačkašima.',
	'Raiders burned the shipyard at ({q}, {r}) to the ground': 'Pljačkaši su spalili brodogradilište na ({q}, {r}) do temelja',
	'The boat at ({q}, {r}) is ready': 'Čamac na ({q}, {r}) je spreman',
	"Armies, caravans and scouts move fast between hexes along its river. The boatwrights' bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron.":
		'Vojske, karavani i izviđači brzo se kreću između polja duž njegove reke. Nagrada brodograditelja za {village}: {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'Bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron.': 'Nagrada za {village}: {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'Done, with no village left to take the bounty.': 'Urađeno, ali nema sela koje bi primilo nagradu.',
	'You freed the captives at ({q}, {r})': 'Oslobodio si zarobljenike na ({q}, {r})',
	'Cultists of Černobog gather at ({q}, {r})': 'Kultisti Černoboga se okupljaju na ({q}, {r})',
	'They work a dark ritual. Scatter them before it ends, for a bounty of at least {bounty} resources; every soldier who falls fighting them brings its end nearer. If it ends, something terrible walks.':
		'Izvode mračni obred. Rasteraj ih pre nego što se završi, za nagradu od najmanje {bounty} resursa; svaki vojnik koji padne u borbi sa njima približava njegov kraj. Ako se završi, nešto strašno hoda.',
	'You broke the ritual at ({q}, {r})': 'Prekinuo si obred na ({q}, {r})',
	'The Avatar of Černobog walks at ({q}, {r})': 'Avatar Černoboga hoda na ({q}, {r})',
	'The ritual is done. The Black God takes flesh and marches on the villages. Slay it for a great bounty.':
		'Obred je završen. Crni bog se otelotvorio i kreće na sela. Ubij ga za veliku nagradu.',
	'The Avatar of Černobog is slain': 'Avatar Černoboga je ubijen',
	'Its flesh falls to ash. Every village of the group gets {bounty} resources.': 'Njegovo telo se pretvara u pepeo. Svako selo grupe dobija {bounty} resursa.',
	'The Leshen rises from the ashes at ({q}, {r})': 'Lešen se diže iz pepela na ({q}, {r})',
	'The burnt forest wakes its lord. The wrath of nature marches on the villages with the beasts of the North. Slay his host for a great bounty.':
		'Spaljena šuma budi svog gospodara. Gnev prirode kreće na sela sa zverima Severa. Uništi njegovu vojsku za veliku nagradu.',
	'The Leshen is felled': 'Lešen je oboren',
	"The water god's blessing": 'Blagoslov boga voda',
	'The rivers you dug run long and the waters are pleased: along every river, armies, caravans and scouts travel twice as fast. The North hates you the more for it.':
		'Reke koje ste iskopali teku daleko i vode su zadovoljne: duž svake reke vojske, karavani i izviđači putuju dvostruko brže. Sever vas zbog toga još više mrzi.',
	"The forge god's blessing": 'Blagoslov boga kovačnice',
	'A unit forged to the last of every craft: the forge god is pleased. Forging costs half and takes half as long for everyone. The North hates you the more for it.':
		'Jedinica iskovana do kraja u svakom zanatu: bog kovačnice je zadovoljan. Kovanje košta upola manje i traje upola kraće za sve. Sever vas zbog toga još više mrzi.',
	'The wrath of nature sinks back into the earth. Every village of the group gets {bounty} resources, and the North rages at his fall.':
		'Gnev prirode ponire nazad u zemlju. Svako selo grupe dobija {bounty} resursa, a Sever besni zbog njegovog pada.',
	'You searched the forbidding ruin at ({q}, {r})': 'Pretražio si zlokobnu ruševinu na ({q}, {r})',
	'The captives at ({q}, {r}) were taken away': 'Zarobljenici sa ({q}, {r}) su odvedeni',
	'The forbidding ruin at ({q}, {r}) sank back into the earth': 'Zlokobna ruševina na ({q}, {r}) potonula je nazad u zemlju',
	'The boatwrights at ({q}, {r}) gave up and left': 'Brodograditelji sa ({q}, {r}) su odustali i otišli',
	'Masons would raise a city in the mountain at ({q}, {r})': 'Zidari bi podigli grad u planini na ({q}, {r})',
	'Send them resources from your villages, and they build a city that makes every village of yours produce {bonus}% more, for good, with a bounty of at least {bounty} resources for everyone. Monsters from under the mountain will strike while it is built; armies standing there fight them. If nobody pays, the next horde from the {front} hates you the more.': 'Pošalji im resurse iz svojih sela, i oni grade grad zbog kog svako tvoje selo zauvek proizvodi {bonus}% više, uz nagradu od najmanje {bounty} resursa za svakoga. Čudovišta ispod planine napadaće dok se gradi; vojske koje tamo stoje bore se protiv njih. Ako niko ne plati, sledeća horda sa {front} vas mrzi još više.',
	'The masons at ({q}, {r}) gave up and left': 'Zidari sa ({q}, {r}) su odustali i otišli',
	'Your army drove the monsters back under the mountain at ({q}, {r})': 'Tvoja vojska je oterala čudovišta nazad pod planinu na ({q}, {r})',
	'Monsters from under the mountain broke your army at ({q}, {r})': 'Čudovišta ispod planine su slomila tvoju vojsku na ({q}, {r})',
	'Monsters from under the mountain overran the city at ({q}, {r})': 'Čudovišta ispod planine su pregazila grad na ({q}, {r})',
	'Monsters wrecked work on the mountain city at ({q}, {r})': 'Čudovišta su uništila deo radova na gradu u planini na ({q}, {r})',
	'The city is set back {hours} hours. Struck down {burns} times of {most}: at {most} the masons give up. Armies standing there fight the next monsters.': 'Grad kasni {hours} h. Oboren {burns} od {most} puta: na {most} zidari odustaju. Vojske koje tamo stoje bore se protiv sledećih čudovišta.',
	'The mountain city at ({q}, {r}) stands': 'Grad u planini na ({q}, {r}) je podignut',
	"Its trade makes every village of yours produce {bonus}% more of every resource, for good. The masons' bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron.": 'Njegova trgovina čini da svako tvoje selo zauvek proizvodi {bonus}% više svakog resursa. Nagrada zidara za {village}: {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'The mountain city at ({q}, {r}) is begun': 'Gradnja grada u planini na ({q}, {r}) je počela',
	'Monsters from under the mountain will strike every {every} hours until it stands; armies standing there fight them.': 'Čudovišta ispod planine napadaće svakih {every} h dok grad ne bude podignut; vojske koje tamo stoje bore se protiv njih.',
	// The forest fortress and the great mountain mine (events.json).
	'Woodsmen would raise a fortress in the forest at ({q}, {r})': 'Šumari bi podigli tvrđavu u šumi na ({q}, {r})',
	'Send them resources from your villages, and they build a fortress that trades its timber for your grain, {per} wood for each grain a caravan brings, for good, with a bounty of at least {bounty} resources for everyone. Beasts of the forest will strike while it is built; armies standing there fight them. If nobody pays, the next horde from the {front} hates you the more.': 'Pošalji im resurse iz svojih sela, i oni grade tvrđavu koja zauvek menja svoje drvo za tvoje žito, {per} drveta za svako žito koje karavan donese, uz nagradu od najmanje {bounty} resursa za svakoga. Šumske zveri napadaće dok se gradi; vojske koje tamo stoje bore se protiv njih. Ako niko ne plati, sledeća horda sa {front} vas mrzi još više.',
	'The forest fortress at ({q}, {r}) is begun': 'Gradnja šumske tvrđave na ({q}, {r}) je počela',
	'Beasts of the forest will strike every {every} hours until it stands; armies standing there fight them.': 'Šumske zveri napadaće svakih {every} h dok tvrđava ne bude podignuta; vojske koje tamo stoje bore se protiv njih.',
	'Your army drove the beasts back into the forest at ({q}, {r})': 'Tvoja vojska je oterala zveri nazad u šumu na ({q}, {r})',
	'Beasts of the forest broke your army at ({q}, {r})': 'Šumske zveri su slomile tvoju vojsku na ({q}, {r})',
	'Beasts wrecked work on the forest fortress at ({q}, {r})': 'Zveri su uništile deo radova na šumskoj tvrđavi na ({q}, {r})',
	'The fortress is set back {hours} hours. Struck down {burns} times of {most}: at {most} the woodsmen give up. Armies standing there fight the next beasts.': 'Tvrđava kasni {hours} h. Oborena {burns} od {most} puta: na {most} šumari odustaju. Vojske koje tamo stoje bore se protiv sledećih zveri.',
	'Beasts of the forest overran the fortress at ({q}, {r})': 'Šumske zveri su pregazile tvrđavu na ({q}, {r})',
	'The woodsmen at ({q}, {r}) gave up and left': 'Šumari sa ({q}, {r}) su odustali i otišli',
	'The forest fortress at ({q}, {r}) stands': 'Šumska tvrđava na ({q}, {r}) je podignuta',
	"A caravan that brings it grain brings back {per} wood for each, for good. The woodsmen's bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron.": 'Karavan koji joj donese žito zauvek vraća {per} drveta za svako. Nagrada šumara za {village}: {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'Miners would open a great mine in the mountain at ({q}, {r})': 'Rudari bi otvorili veliki rudnik u planini na ({q}, {r})',
	'Send them resources from your villages, and they open a great mine that trades its iron for your grain, {per} iron for each grain a caravan brings, for good, with a bounty of at least {bounty} resources for everyone. Monsters from under the mountain will strike while it is dug; armies standing there fight them. If nobody pays, the next horde from the {front} hates you the more.': 'Pošalji im resurse iz svojih sela, i oni otvaraju veliki rudnik koji zauvek menja svoje gvožđe za tvoje žito, {per} gvožđa za svako žito koje karavan donese, uz nagradu od najmanje {bounty} resursa za svakoga. Čudovišta ispod planine napadaće dok se kopa; vojske koje tamo stoje bore se protiv njih. Ako niko ne plati, sledeća horda sa {front} vas mrzi još više.',
	'The great mountain mine at ({q}, {r}) is begun': 'Kopanje velikog planinskog rudnika na ({q}, {r}) je počelo',
	'Monsters from under the mountain will strike every {every} hours until the mine is open; armies standing there fight them.': 'Čudovišta ispod planine napadaće svakih {every} h dok rudnik ne bude otvoren; vojske koje tamo stoje bore se protiv njih.',
	'Monsters wrecked work on the great mountain mine at ({q}, {r})': 'Čudovišta su uništila deo radova na velikom planinskom rudniku na ({q}, {r})',
	'The mine is set back {hours} hours. Struck down {burns} times of {most}: at {most} the miners give up. Armies standing there fight the next monsters.': 'Rudnik kasni {hours} h. Oboren {burns} od {most} puta: na {most} rudari odustaju. Vojske koje tamo stoje bore se protiv sledećih čudovišta.',
	'Monsters from under the mountain overran the mine at ({q}, {r})': 'Čudovišta ispod planine su pregazila rudnik na ({q}, {r})',
	'The miners at ({q}, {r}) gave up and left': 'Rudari sa ({q}, {r}) su odustali i otišli',
	'The great mountain mine at ({q}, {r}) is open': 'Veliki planinski rudnik na ({q}, {r}) je otvoren',
	"A caravan that brings it grain brings back {per} iron for each, for good. The miners' bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron.": 'Karavan koji mu donese žito zauvek vraća {per} gvožđa za svako. Nagrada rudara za {village}: {wood} drveta, {stone} kamena, {grain} žita i {iron} gvožđa.',
	'The next horde from the {front} hates you the more for it: +{hatred}% attack and defense.': 'Sledeća horda sa {front} zbog toga vas mrzi još više: +{hatred}% napada i odbrane.',
	'Nothing more came of it.': 'Ništa više od toga nije proizašlo.',
	'Armies, caravans and scouts move fast between hexes along its river.': 'Vojske, karavani i izviđači brzo se kreću između polja duž njegove reke.',
	'Your army drove the raiders off the shipyard at ({q}, {r})': 'Tvoja vojska je oterala pljačkaše iz brodogradilišta na ({q}, {r})',
	'Raiders broke your army at the shipyard at ({q}, {r})': 'Pljačkaši su slomili tvoju vojsku u brodogradilištu na ({q}, {r})',
	'{kills} of them fell, for {lost} of yours.': 'Palo ih je {kills}, a tvojih {lost}.',
	'a wagon fort': 'kolski tabor',
	'a river crossing': 'rečni prelaz',
	'That hex is not on the map': 'To polje nije na mapi',
	'Too close to the Holy City': 'Preblizu Svetom gradu',
	'An outpost stands there': 'Tamo stoji ispostava',
};

const TABLES: Record<string, Record<string, string>> = {
	sr: SERBIAN,
};

/** The notice tables by language, bundled into the app for the local engine. */
export const NOTICE_TABLES: Readonly<Record<string, Readonly<Record<string, string>>>> = TABLES;

const merged = new Map<string, Record<string, string>>();

/** The notice table over the client's catalog, for `language`; null for English. */
function table(language: Language): Record<string, string> | null {
	const tag = String(language).toLowerCase().startsWith('sr') ? 'sr' : String(language).toLowerCase();
	const own = TABLES[tag];
	if (!own) return null;
	let all = merged.get(tag);
	if (!all) {
		all = { ...readCatalog(CATALOGS[tag]), ...own };
		merged.set(tag, all);
	}
	return all;
}

/** A gettext catalog's translations (msgid → msgstr, plural forms left out); {} without the file. */
export function parsePo(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	const unquote = (line: string) => JSON.parse(line.trim()) as string;
	let id: string | null = null;
	let str: string | null = null;
	let field: 'id' | 'str' | null = null;
	const flush = () => {
		if (id && str) out[id] = str;
		id = str = null;
		field = null;
	};
	for (const line of text.split(/\r?\n/)) {
		if (line.startsWith('msgid ')) {
			flush();
			id = unquote(line.slice(6));
			field = 'id';
		} else if (line.startsWith('msgstr ')) {
			str = unquote(line.slice(7));
			field = 'str';
		} else if (line.startsWith('"') && field) {
			if (field === 'id') id += unquote(line);
			else str += unquote(line);
		} else if (line.startsWith('msgid_plural') || line.startsWith('msgstr[')) {
			// Plural entries are the client's own.
			id = null;
			field = null;
		}
	}
	flush();
	return out;
}

function readCatalog(path: string | undefined): Record<string, string> {
	if (!path) return {};
	try {
		return parsePo(readFileSync(path, 'utf8'));
	} catch {
		return {};
	}
}

/** A value filled into a template, in `t`: as written, or capitalised as the
 * data has it ("severe" → "Severe" → "teška"), or each of a list's items. */
function translateValue(t: Record<string, string>, value: string): string {
	if (t[value]) return t[value];
	const capital = value.charAt(0).toUpperCase() + value.slice(1);
	if (capital !== value && t[capital]) {
		const found = t[capital];
		return found.charAt(0).toLowerCase() + found.slice(1);
	}
	if (value.includes(', ')) return value.split(', ').map((part) => translateValue(t, part)).join(', ');
	return value;
}

/** Fills `{name}` placeholders from `vars` (missing ones are left as-is). */
export function fill(template: string, vars?: Record<string, string | number>): string {
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

/** Renders an English template in `language`, then fills its values. */
export function localize(language: Language, template: string, vars?: Record<string, string | number>): string {
	const t = table(language);
	if (!t) return fill(template, vars);
	const values = vars && Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === 'string' ? translateValue(t, v) : v]));
	return fill(t[template] ?? template, values);
}
