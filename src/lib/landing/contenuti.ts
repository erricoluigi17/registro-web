/**
 * PAGINA DELLE VISITE (`/visita`) · I CONTENUTI.
 *
 * Solo dati: nessuna logica, nessun HTML. Il rendering è in `pagina.ts`. La pagina riprende la landing dell'anno scorso
 * del sito (kidville.it/kidville-iscrizioni-26-27-aperte) con i cambi che il titolare ha approvato uno per uno il
 * 10/12/2026: tredici fasce, nell'ordine scritto in `CONTENUTI`. Si scrive col voi, mai prezzi, mai la scuola statale o
 * altre scuole, le paure solo con fatti veri (`00 CONTESTO/07_offerta.md` del brain). La scritta «dopo le 16» non
 * compare in nessun punto (decisione del 10/12/2026: l'ora si sceglie su WhatsApp).
 *
 * ⚠️ Il repository è pubblico. Le recensioni sono testi pubblicati su Google, copiati parola per parola, firmati col
 * solo nome di battesimo e la sede come ha scelto il titolare; i nomi di maestre, direttrici e bambini sono tagliati con
 * «[…]». Il numero WhatsApp è quello generale della scuola, stampato sui biglietti da visita.
 */

export const SEDI_SLUG = ['giugliano', 'aversa', 'cesa'] as const
export type SedeSlug = (typeof SEDI_SLUG)[number]

export const ETA = ['nido', 'infanzia', 'primaria'] as const
export type Eta = (typeof ETA)[number]

/** Cambia a ogni versione dei testi: finisce nell'evento `richiesta_sito`, così si sa quale pagina ha convinto.
 *  `2026-12-11.1`: la domanda sui cookie del modulo nuova (le richieste prima hanno `2026-12-10.3`). */
export const VERSIONE_PAGINA = '2026-12-11.1'

/**
 * Il testo della casella del modulo: quello della landing dell'anno scorso più la riga su WhatsApp, senza la quale
 * l'assistente non può scrivere per primo (decisione del 10/12/2026). Il server lo registra con l'ora nell'evento.
 */
/**
 * La domanda sui cookie dentro il modulo (spec del 10/12/2026): rispondere è obbligatorio, accettare no. È la stessa
 * scelta del riquadro in fondo allo schermo. Testo approvato dal titolare l'11/12/2026 (prima: «Possiamo usare i cookie
 * di Meta e Google per capire se i nostri annunci funzionano?»); il riquadro resta com'era.
 */
export const DOMANDA_COOKIE =
  'Ci aiutate a capire quali annunci fanno arrivare le famiglie a Kidville? Per saperlo usiamo i cookie di Meta e Google.'

export const FRASE_CONSENSO =
  "Ho letto e accetto l'Informativa sulla Privacy. Il trattamento dei miei dati personali avverrà nel rispetto del " +
  'Regolamento UE 2016/679 (GDPR) e accetto di essere ricontattato, anche su WhatsApp.'

export interface Foto {
  /** Nome del file senza larghezza ed estensione: `public/visita/foto/<file>-<480|640|828|1200>.webp`. */
  file: string
  alt: string
  /** Proporzioni del file (le quattro larghezze le mantengono). */
  larghezza: number
  altezza: number
  /** Sotto le foto di ambiente si scrive la sede. `null` per le foto con i bambini. */
  didascalia: string | null
}

export interface Momento {
  titolo: string
  testo: string
  foto: Foto
  /**
   * La foto da mostrare quando il link dice la sede (`?sede=`), se fra le ritoccate ce n'è una adatta di quella sede.
   * Scelta a mano perché nello stesso pannello una foto non si ripeta; la didascalia della foto dice già la sede giusta.
   */
  perSede?: Partial<Record<SedeSlug, Foto>>
}

/** Un punto di «Perché scegliere Kidville»: icona nel tondo giallo, titoletto giallo, una riga. */
export interface Punto {
  /** Nome del file in `public/visita/icone/` (senza `.webp`), prodotto da `scripts/landing-marchio.mjs`. */
  icona: string
  titolo: string
  testo: string
}

export interface Laboratorio {
  icona: string
  nome: string
  riga: string
}

export interface Sede {
  slug: SedeSlug
  comune: string
  indirizzo: string
  gradi: Eta[]
  foto: Foto
}

export interface Recensione {
  /** Il solo nome di battesimo, come sulla scheda Google: mai il cognome. */
  nome: string
  sede: SedeSlug
  testo: string
}

export interface Dubbio {
  domanda: string
  risposta: string
  /** Il reel che risponde, quando è uscito: parte solo se lo si tocca. */
  reel: { src: string; poster: string } | null
}

/** Un titolo «metà leggero e metà nero», come sulle fasce d'invito del sito. */
export interface DuePesi {
  leggero: string
  forte: string
}

export interface ContenutiVisita {
  versione: string
  /** Indirizzo pubblico della pagina, per l'anteprima nei messaggi (`og:image` vuole un indirizzo intero). */
  origine: string
  apertura: {
    benvenuti: string
    servizi: string
    bollino: { sopra: string; anno: string; sotto: string }
    sedi: string
    titolo: string
    sottotitolo: string
    pulsante: string
    video: { src: string; copertina: string; larghezza: number; altezza: number }
  }
  /** Sotto ogni pulsante «Prenotate la visita». */
  rigaVisite: string
  perche: { titolo: string; foto: Foto; punti: Punto[] }
  inviti: [DuePesi, DuePesi]
  sedi: { titolo: string; sottotitolo: string; elenco: Sede[] }
  /** La striscia di foto con i bambini: le sceglie il titolare dai provini numerati. */
  fotoBambini: { foto: Foto; riga: string }[]
  metodo: { titolo: string; testo: string; giornata: string }
  giornate: Record<Eta, Momento[]>
  laboratori: { titolo: string; sottotitolo: string; elenco: Laboratorio[] }
  genitori: {
    titolo: string
    google: { sede: SedeSlug; voto: string; recensioni: number }[]
    recensioni: Recensione[]
  }
  dubbi: { titolo: string; elenco: Dubbio[] }
  /** La nota sui posti. Le parti fra `**` sono in nero. */
  posti: string
  come: DuePesi & { passi: string[] }
  modulo: { titolo: string; sottotitolo: string; pulsante: string }
  whatsapp: { numero: string; leggibile: string }
  /** Il reel «in trenta secondi» sulla pagina di grazie, quando c'è. */
  reelGrazie: { src: string; poster: string } | null
  piede: { ragioneSociale: string; partitaIva: string }
  pixelId: string
  /** Lo stream web di Google Analytics di www.kidville.it, già collegato a Google Ads. */
  googleId: string
}

const foto = (file: string, alt: string, larghezza: number, altezza: number, didascalia: string | null = null): Foto =>
  ({ file, alt, larghezza, altezza, didascalia })

const G = 'Kidville Giugliano'
const A = 'Kidville Aversa'
const C = 'Kidville Cesa'

/**
 * Le foto, una volta sola. Mai pupazzi o disegni Disney: quattro foto sono ritagliate per lasciarli fuori
 * (`scripts/landing-foto.mjs`, `RITAGLI`), e le misure qui sotto sono quelle del ritaglio.
 */
const F = {
  pittura: foto('kidville-infanzia-pittura-cavalletto', 'Bambini con la tuta Kidville dipingono al cavalletto', 1080, 1350),
  lente: foto('kidville-infanzia-scienziata-con-lente', 'Una bambina col camice guarda con la lente d’ingrandimento', 1600, 1600),
  biscotti: foto('kidville-infanzia-biscotti-di-natale', 'Bambini che decorano i biscotti di Natale', 1600, 1600),
  notte: foto('kidville-laboratorio-notte-stellata', 'Due bambini con la tuta Kidville rimettono una stella sul tappeto della Notte stellata', 1080, 1080),
  colori: foto('kidville-laboratorio-colori-insieme', 'Due bambine con la divisa Kidville ridono col pennello in mano', 1200, 1200),
  zuccherini: foto('kidville-laboratorio-biscotti-zuccherini', 'Un bambino col cappello da elfo mette gli zuccherini sui biscotti', 1200, 1200),
  impasto: foto('kidville-laboratorio-biscotti-impasto', 'Due mani di bambino impastano i biscotti nella ciotola', 1200, 1200),
  gNanna: foto('kidville-giugliano-nido-stanza-nanna', 'Stanza della nanna con le stelle sul soffitto', 1164, 727, `La stanza della nanna · ${G}`),
  gPsico: foto('kidville-giugliano-nido-psicomotricita', 'Sala di psicomotricità con il percorso morbido', 1600, 1062, `Psicomotricità · ${G}`),
  gPrimaria: foto('kidville-giugliano-primaria-aula', 'Aula della primaria con la lavagna digitale', 1600, 1062, `Aula della primaria · ${G}`),
  gGioco: foto('kidville-giugliano-nido-sala-gioco', 'Sala gioco del nido con gli armadietti e il tappeto', 940, 782, `Sala gioco del nido · ${G}`),
  gGioco2: foto('kidville-giugliano-nido-sala-gioco-2', 'Angolo della sala gioco del nido con i cubi e le sedioline', 740, 1160, `Sala gioco del nido · ${G}`),
  gPrimaria2: foto('kidville-giugliano-primaria-aula-2', 'Banchi di un’aula della primaria', 1600, 1600, `Aula della primaria · ${G}`),
  cFacciata: foto('kidville-cesa-facciata', 'La scuola di Cesa vista dall’alto', 1600, 1195, `La scuola · ${C}`),
  cGiardino: foto('kidville-cesa-facciata-giardino', 'La scuola di Cesa vista dal giardino', 1600, 1600, `Il giardino · ${C}`),
  cNido: foto('kidville-cesa-nido-sezione', 'Sezione del nido', 1600, 1195, `Sezione del nido · ${C}`),
  cVerde: foto('kidville-cesa-infanzia-aula-verde', 'Aula verde dell’infanzia', 1600, 1195, `Aula dell’infanzia · ${C}`),
  cPianoAlto: foto('kidville-cesa-aula-piano-alto', 'Aula luminosa al piano alto', 1600, 1195, `Aula · ${C}`),
  cVolte: foto('kidville-cesa-nido-sala-volte', 'Sala del nido con il soffitto a volte', 1230, 984, `Sala del nido · ${C}`),
  cPrimaria: foto('kidville-cesa-primaria-aula', 'Aula della primaria', 1600, 1195, `Aula della primaria · ${C}`),
  cNidoAula: foto('kidville-cesa-nido-aula', 'Aula del nido', 1600, 1600, `Aula del nido · ${C}`),
  aGiardino: foto('kidville-aversa-giardino-scivolo', 'Giardino con lo scivolo', 1600, 1600, `Il giardino · ${A}`),
  aIngresso: foto('kidville-aversa-ingresso-accoglienza', 'Ingresso e accoglienza', 1600, 1195, `L’ingresso · ${A}`),
  aBancone: foto('kidville-aversa-ingresso-bancone', 'Il bancone all’ingresso', 1600, 1600, `L’ingresso · ${A}`),
} satisfies Record<string, Foto>

/** Tutte le foto che la pagina usa: lo script `scripts/landing-foto.mjs` e la prova delle foto leggono da qui. */
export const FOTO_DELLA_PAGINA: readonly Foto[] = Object.values(F)

export const CONTENUTI: ContenutiVisita = {
  versione: VERSIONE_PAGINA,
  origine: 'https://app.kidville.it',

  // 1 · Apertura (verde con le casette)
  apertura: {
    benvenuti: 'Benvenuti a',
    servizi: 'Nido - Infanzia - Primaria - Campo estivo',
    bollino: { sopra: 'Iscrizioni', anno: '2027/28', sotto: 'Ora aperte' },
    sedi: 'Giugliano - Cesa - Aversa',
    titolo: 'La città dove cresce chi gioca',
    sottotitolo: 'Inglese col madrelingua · Laboratori · La giornata nell’app',
    pulsante: 'Prenotate la visita',
    // Il video della landing dell'anno scorso, finché non ci sono quelli di quest'anno. Parte solo al tocco.
    video: { src: '/visita/video-kidville.mp4', copertina: '/visita/video-kidville.webp', larghezza: 540, altezza: 960 },
  },
  rigaVisite: 'Visite su appuntamento. Vi scriviamo su WhatsApp.',

  // 2 · Perché scegliere Kidville (verde)
  perche: {
    titolo: 'Perché scegliere Kidville',
    // Scelta dal titolare il 10/12/2026 (provino 8): in 4:5, come l'ha vista.
    foto: F.pittura,
    punti: [
      { icona: 'inglese', titolo: 'Inglese col madrelingua', testo: 'Dai 3 anni gli insegnanti madrelingua di British Institutes entrano in classe. È compreso, non è un corso a parte.' },
      { icona: 'musica', titolo: 'Musica, danza, teatro e psicomotricità', testo: 'I laboratori sono il cuore della didattica Kidville: si impara con il corpo, la voce e le mani.' },
      { icona: 'app', titolo: 'La giornata nell’app', testo: 'Le maestre vi raccontano la giornata di vostro figlio nell’app Kidville.' },
      { icona: 'orario', titolo: 'Dalle 7:30 alle 18', testo: 'Si entra dalle 7:30, a Cesa dalle 7:00. Si esce entro le 16, o alle 18 col Long\u00a0time.' },
      { icona: 'documenti', titolo: 'Bonus nido', testo: 'Per il bonus nido dell’INPS vi diamo tutti i documenti che servono. La domanda la fate voi.' },
      { icona: 'scuola', titolo: 'Dal nido alla primaria', testo: 'Nella stessa scuola, a Giugliano e a Cesa. Ad Aversa ci sono il nido e l’infanzia.' },
    ],
  },

  // 3 e 7 · Le due fasce d'invito col Sindaco (gialla, poi verde)
  inviti: [
    { leggero: 'Venite a vedere', forte: 'la scuola' },
    { leggero: 'Scegliete la sede', forte: 'e prenotate' },
  ],

  // 4 · Le nostre sedi (verde, corta: tutte e tre in una schermata)
  sedi: {
    titolo: 'Le nostre sedi',
    sottotitolo: 'Scoprite la scuola Kidville più vicina a voi',
    elenco: [
      // L'indirizzo di Giugliano è quello della scheda Google: da confermare col titolare (nel brain c'è «Via Antica Giardini 5»).
      { slug: 'giugliano', comune: 'Giugliano', indirizzo: 'Via Prima Traversa Antica Giardini 5, Giugliano in Campania', gradi: ['nido', 'infanzia', 'primaria'], foto: F.gGioco2 },
      { slug: 'cesa', comune: 'Cesa', indirizzo: 'Via Filippo Turati 2, Cesa', gradi: ['nido', 'infanzia', 'primaria'], foto: F.cGiardino },
      { slug: 'aversa', comune: 'Aversa', indirizzo: 'Via dell’Archeologia 54, Aversa', gradi: ['nido', 'infanzia'], foto: F.aBancone },
    ],
  },

  // 5 · Foto con i bambini (crema), quadrate. Scelte dal titolare il 10/12/2026 (provini 3, 4, 22, 44, 57, 54), con la
  // riga che ha visto sotto ogni foto, parola per parola.
  fotoBambini: [
    { foto: F.lente, riga: 'La Giornata della scienza: si guarda tutto con la lente' },
    { foto: F.biscotti, riga: 'A Natale i biscotti li decorano loro' },
    { foto: F.notte, riga: 'Sul tappeto della Notte stellata la stella torna al suo posto' },
    { foto: F.colori, riga: 'Si colora insieme, e intanto si ride' },
    { foto: F.zuccherini, riga: 'Un pizzico di zuccherini, con due dita' },
    { foto: F.impasto, riga: 'Le mani in pasta, per davvero' },
  ],

  // 6 · Il nostro metodo e la giornata (gialla)
  metodo: {
    titolo: 'Il nostro metodo',
    testo: 'Crescere con gioia, imparare con naturalezza: con il gioco, l’inglese e i laboratori i bambini diventano autonomi e curiosi.',
    giornata: 'La giornata di vostro figlio',
  },
  giornate: {
    nido: [
      { titolo: 'Accoglienza', testo: 'Ogni mattina le stesse educatrici: ritrovare le facce del giorno prima rende il distacco più semplice.', foto: F.gGioco,
        perSede: { cesa: F.cNido, aversa: F.aIngresso } },
      { titolo: 'Gioco e musica', testo: 'Musica, psicomotricità e gioco, sempre nello stesso ordine: così sa cosa arriva dopo.', foto: F.gPsico,
        perSede: { cesa: F.cNidoAula } },
      { titolo: 'La pappa', testo: 'La pappa ogni giorno alla stessa ora. Quando vede il bavaglino, sa che arriva.', foto: F.cVolte },
      { titolo: 'La nanna', testo: 'Si dorme in una stanza fatta per il riposo, con la luce bassa e le stelle sul soffitto.', foto: F.gNanna },
      { titolo: 'L’uscita', testo: 'Quando venite a prenderlo sapete già com’è andata: la giornata ve la raccontano nell’app.', foto: F.gGioco2,
        perSede: { cesa: F.cGiardino, aversa: F.aBancone } },
    ],
    infanzia: [
      { titolo: 'Accoglienza', testo: 'Si entra dalle 7:30, a Cesa dalle 7:00. In sezione ritrova la sua maestra e i compagni di ogni giorno.', foto: F.cVerde,
        perSede: { aversa: F.aIngresso } },
      { titolo: 'Inglese', testo: 'Il madrelingua di British Institutes entra in classe durante l’orario di scuola. Jump, e saltano. Stop, e si fermano.', foto: F.cPianoAlto },
      { titolo: 'Laboratori', testo: 'Musica, danza, teatro, arte e psicomotricità: imparano con il corpo e con le mani.', foto: F.gPsico },
      { titolo: 'L’uscita', testo: 'Si esce entro le 16, o si resta al Long\u00a0time fino alle 18. E nell’app trovate com’è andata.', foto: F.cGiardino,
        perSede: { aversa: F.aGiardino } },
    ],
    primaria: [
      { titolo: 'In classe', testo: 'C’è la LIM, la lavagna digitale: alla lavagna ci vanno loro, uno alla volta.', foto: F.gPrimaria },
      { titolo: 'Inglese', testo: 'Il madrelingua di British Institutes in classe, durante l’orario di scuola. È compreso, non è un corso a parte.', foto: F.cPrimaria },
      { titolo: 'La giornata nell’app', testo: 'Nell’app la maestra vi racconta la giornata di vostro figlio, non quella della classe.', foto: F.gPrimaria2 },
      { titolo: 'L’uscita', testo: 'Si esce entro le 16; col Long\u00a0time si resta fino alle 18.', foto: F.cFacciata },
    ],
  },

  // 8 · Laboratori (crema): sette, tutti a vista. «Informatico» non c'è più: alla primaria c'è la LIM.
  laboratori: {
    titolo: 'Laboratori',
    sottotitolo: 'I laboratori sono il cuore dell’esperienza educativa Kidville',
    elenco: [
      { icona: 'danza', nome: 'Danza', riga: 'Il ritmo, l’equilibrio e la gioia di muoversi insieme.' },
      { icona: 'musica', nome: 'Musica', riga: 'Cantano, suonano e battono il tempo.' },
      { icona: 'arte', nome: 'Arte', riga: 'Colori, pennelli e mani in pasta.' },
      { icona: 'teatro', nome: 'Teatro', riga: 'Parlano davanti agli altri, e si divertono.' },
      { icona: 'inglese', nome: 'Inglese col madrelingua', riga: 'Dai 3 anni, con British Institutes.' },
      { icona: 'psicomotricita', nome: 'Psicomotricità', riga: 'Il corpo, lo spazio e gli altri.' },
      { icona: 'robotica', nome: 'Robotica', riga: 'Piccoli robot da comandare, giocando.' },
    ],
  },

  // 9 · Cosa dicono i genitori (verde). Testi di Google parola per parola, tagli segnati con «[…]». Voti e numeri del
  // 10/12/2026 (file 50 della campagna, nel brain). Aversa non ha ancora recensioni.
  genitori: {
    titolo: 'Cosa dicono i genitori',
    google: [
      { sede: 'cesa', voto: '5,0', recensioni: 27 },
      { sede: 'giugliano', voto: '4,7', recensioni: 46 },
    ],
    recensioni: [
      { nome: 'Celeste', sede: 'cesa', testo: 'E pensare che i primi giorni piangeva disperato, ad oggi vederlo felice mi riempie il cuore di gioia […] Grazie per la pazienza, vederlo sereno è la dimostrazione che sta in buone mani' },
      { nome: 'Francesca', sede: 'giugliano', testo: 'Consiglio questa struttura. Ho trovato serietà e professionalità. Esperienza positiva e molto costruttiva. Le insegnanti del nido tutte molto dolci, pazienti e capaci.' },
      { nome: 'Ornella', sede: 'giugliano', testo: 'Ambiente fantastico, educatrici meravigliose, empatiche ma allo stesso tempo preparatissime. Un sacco di attività extra didattiche. […] Una tranquillità impagabile per una mamma!' },
      { nome: 'Michela', sede: 'cesa', testo: '[…] vedere la felicità negli occhi dei miei bambini ogni volta che entrano mi riempie il cuore di gioia. […] Una scuola colorata, inclusiva ,innovativa, e soprattutto una scuola dove non lascia indietro nessuno.' },
    ],
  },

  // 10 · I dubbi più frequenti (crema): le quattro domande scelte dal titolare, ognuna con un fatto vero.
  dubbi: {
    titolo: 'I dubbi più frequenti',
    elenco: [
      {
        domanda: 'È troppo piccolo per il nido?',
        risposta: 'Il nido accoglie i bambini dai 3 mesi. A quell’età, per stare bene, gli serve sapere cosa succede dopo: per questo la giornata va sempre nello stesso ordine, con le stesse educatrici.',
        reel: null,
      },
      {
        domanda: 'Giocano e basta?',
        risposta: 'Giocano, e tanto. A danza aspettano la musica e partono insieme; a musica battono il ritmo, cioè contano. E la nostra scuola dell’infanzia è paritaria: segue il programma del Ministero.',
        reel: null,
      },
      {
        domanda: 'L’inglese non lo farà alle elementari?',
        risposta: 'Da noi comincia a 3 anni: gli insegnanti madrelingua di British Institutes entrano in classe durante l’orario di scuola, e le maestre riprendono le stesse parole durante la giornata. Ed è compreso.',
        reel: null,
      },
      {
        domanda: 'Sarà uno dei tanti?',
        risposta: 'Nell’app la maestra vi racconta la giornata di vostro figlio, non quella della classe. E con le famiglie ci confrontiamo ogni giorno, all’ingresso e all’uscita.',
        reel: null,
      },
    ],
  },

  // 11 · Nota sui posti (verde): vera, le famiglie di oggi confermano quasi tutte.
  posti: 'NB: per l’anno **2027/28** restano **pochi posti**: prenotate la visita prima che finiscano.',

  // 12 · Come funziona la visita (gialla)
  come: {
    leggero: 'Come funziona',
    forte: 'la visita',
    passi: [
      'Lasciate il numero nel modulo qui sotto.',
      'Vi scriviamo su WhatsApp e scegliete giorno e ora.',
      'Vi accoglie la referente e vi fa vedere la scuola.',
    ],
  },

  // 13 · Il modulo (crema), come quello dell'anno scorso
  modulo: {
    titolo: 'Prenotate un colloquio gratuito',
    sottotitolo: 'Vi ricontatteremo entro 24 ore',
    pulsante: 'Richiedi informazioni',
  },

  whatsapp: { numero: '393318153108', leggibile: '331 815 3108' },
  reelGrazie: null,
  piede: { ragioneSociale: 'Scuola dell’Infanzia La Favola Società Cooperativa', partitaIva: '03394870616' },
  pixelId: '1652256406137396',
  googleId: 'G-PQ6XBNW9GZ',
}

/** Il nome dell'età come lo legge un genitore. */
export const NOME_ETA: Record<Eta, string> = { nido: 'Nido', infanzia: 'Infanzia', primaria: 'Primaria' }
export const COMUNE_SEDE: Record<SedeSlug, string> = { giugliano: 'Giugliano', aversa: 'Aversa', cesa: 'Cesa' }
/** L'ordine delle sedi nel menu del modulo: quello della landing dell'anno scorso. */
export const SEDI_DEL_MENU: readonly SedeSlug[] = ['cesa', 'aversa', 'giugliano']
