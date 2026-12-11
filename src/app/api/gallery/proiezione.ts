/**
 * Che cosa esce dalla galleria, e a chi.
 *
 * `GET /api/gallery` legge `galleria_media_v2` con `select('*')` e propaga
 * `...media` al chiamante. Nel ramo del GENITORE (`?studentId=`) usciva così
 * anche `tag_students`: gli uuid degli **altri minori ritratti nella stessa foto
 * di gruppo**, cioè i figli di altre famiglie.
 *
 * Non è sfruttabile — ogni endpoint che accetta un uuid di alunno ha il proprio
 * gate — ed è coerente con la regola in vigore («una foto con più di un bambino
 * taggato non è privata»). Ma è un campo che l'interfaccia del genitore non usa:
 * `tag_students` compare solo in `MediaGrid` e in `teacher/gallery`, cioè in
 * schermate di personale. GDPR art. 5.1.c: il dato che non serve non si manda.
 *
 * Sta in un file suo, e non dentro il `.map()` della route, per due ragioni:
 * è verificabile senza montare tutta la route, ed è UN posto solo il giorno in
 * cui la galleria avrà una seconda strada di lettura.
 */
/**
 * Le colonne della pubblicazione programmata che una famiglia non deve ricevere.
 *
 * `programmata_per` dice che un contenuto era in attesa (e per quando), `annuncio_il` che l'avviso era
 * stato raccolto, `trattenuta_il` / `trattenuta_motivo` che qualcuno lo aveva fermato (per la liberatoria
 * di un bambino, o dopo un ripristino): sono la cucina della scuola, non qualcosa che le famiglie leggono.
 * `pubblicata_il` invece non sparisce: diventa la data che la famiglia vede (vedi sotto).
 */
const COLONNE_SOLO_STAFF = ['programmata_per', 'pubblicata_il', 'annuncio_il', 'trattenuta_il', 'trattenuta_motivo'] as const

type ColonneSoloStaff = (typeof COLONNE_SOLO_STAFF)[number]

/**
 * ⚠️ PER LA FAMIGLIA LA DATA È QUELLA DI USCITA. Un contenuto programmato è stato caricato giorni prima di
 * comparire: se la famiglia leggesse `created_at`, lo troverebbe «vecchio» e infilato in mezzo a ciò che è già
 * uscito. Qui `created_at` diventa `pubblicata_il` quando c'è (per le foto di sempre è NULL e resta com'è).
 * Per lo staff `created_at` è sempre il vero istante di caricamento.
 */
export function proiettaPerGenitore<T extends Record<string, unknown>>(
    media: T,
    perGenitore: boolean,
): T | Omit<T, 'tag_students' | ColonneSoloStaff> {
    if (!perGenitore) return media;
    // Copia: la stessa riga può servire due destinatari nello stesso processo, e
    // un `delete` sull'originale li accontenterebbe entrambi con l'ultimo.
    const copia: Record<string, unknown> = { ...media };
    delete copia.tag_students;
    const uscita = copia.pubblicata_il;
    for (const colonna of COLONNE_SOLO_STAFF) delete copia[colonna];
    if (typeof uscita === 'string' && uscita.length > 0) copia.created_at = uscita;
    return copia as Omit<T, 'tag_students' | ColonneSoloStaff>;
}
