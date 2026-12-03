#!/usr/bin/env python3
"""Hook PreToolUse sugli strumenti SQL di Supabase — il FRENO sulle istruzioni distruttive.

Robustezza, seconda serie, sessione 2 (decisione T3 del titolare, 20/10/2026): un agente non
lancia più da solo un'istruzione distruttiva sul database di produzione, dove ci sono le domande
di iscrizione vere, con i dati di minori.

COSA FERMA (risposta ``deny``):
  · ``apply_migration``, SEMPRE: le migrazioni le applica l'integrazione GitHub di Supabase al
    merge della PR, con la version del file; il merge lo fa l'assistente (il Capo dei rilasci del
    team 8) dopo il sì scritto del titolare, con i controlli verdi (decisione del titolare del 01/12/2026);
  · in ``execute_sql``: ``DELETE FROM``, ``DROP`` (anche ``ALTER … DROP``), ``TRUNCATE``,
    ``UPDATE`` senza ``WHERE`` al suo stesso livello (anche con ``WHERE true`` o ``WHERE 1=1``, che equivalgono
    a nessun ``WHERE``), e gli interruttori che spengono la scatola
    nera, i registri o i trigger (``registri.manutenzione``, ``scatola_nera.manutenzione``,
    ``scatola_nera.senza_storico``, ``anno_chiuso.oblio``, ``anno_passaggio.in_corso``, ``anno_scolastico.riempimento``,
    ``session_replication_role``, ``DISABLE TRIGGER``, e per nome le quattro funzioni dell'oblio
    ``anno_oblio_attiva``/``spegni``/``scrivi``/``svuota``), e ogni scrittura (``UPDATE``, ``INSERT``, ``MERGE``)
    su ``anno_regole`` e ``anno_tabelle``, le manopole dell'anno scolastico;
  · ciò che non sa leggere (input rotto, stringa o commento non chiuso, errore interno);
  · oltre il piano (25/10/2026): le stesse categorie dentro una stringa che viene ESEGUITA
    (``EXECUTE`` di PL/pgSQL anche con ``format()`` o ``||``, ``cron.schedule``/``alter_job``,
    ``dblink_exec``, il corpo fra apici di un ``DO`` o di una funzione) e ``MERGE … THEN DELETE``;
  · ritocco dalla revisione (25/10/2026): ``ALTER TABLE … DISABLE ROW LEVEL SECURITY`` e
    ``ALTER TABLE … NO FORCE ROW LEVEL SECURITY``, che aprono una tabella coi dati dei minori a chi
    le policy tenevano fuori (anche con schema, ``ONLY``, ``IF EXISTS``, in minuscolo, dentro un
    ``DO`` o un ``EXECUTE``). ``ENABLE`` e ``FORCE`` sono il verso sicuro e passano.

LIMITI NOTI (passano): una funzione già nel database che scrive (``SELECT public.f()``); parole
spezzate apposta (``'DEL' || 'ETE FROM …'``, il nome di un interruttore costruito con ``||``);
``REVOKE``, ``ALTER … RENAME``, le altre vie per scavalcare la RLS (una policy riscritta con
``USING (true)``, ``ALTER ROLE … BYPASSRLS``), ``CREATE OR REPLACE`` di una funzione esistente,
``COPY``. Il freno ferma gli sbagli, non chi lo vuole aggirare: dal terminale vale quanto scritto in
«ANCHE DAL TERMINALE», e resta fuori uno script con ``DATABASE_URL``.

COSA LASCIA PASSARE (nessun output: decide la modalità di permesso, come senza freno):
  ``SELECT`` (anche su ``pg_class.relrowsecurity``), ``INSERT`` (anche ``ON CONFLICT … DO UPDATE``),
  ``UPDATE … WHERE``, ``CREATE``, ``EXPLAIN`` di una lettura, ``GRANT``,
  ``ENABLE ROW LEVEL SECURITY`` e ``FORCE ROW LEVEL SECURITY``. Il freno non approva mai niente:
  nega, oppure tace.

PERCHÉ ``deny`` E NON ``ask``: un ``ask`` diventa una richiesta di permesso, e la richiesta di
permesso la approva da solo ``auto_allow_permission.py`` (evento ``PermissionRequest``). Un
``ask`` qui sarebbe un freno dipinto.

PERCHÉ FAIL-CLOSED, al contrario degli altri due hook: quelli, se si rompono, restituiscono la
decisione all'utente; questo, se si rompesse lasciando passare, lascerebbe passare un ``DROP``.
Resta un buco che nessun codice qui dentro può chiudere: se ``python3`` manca o l'hook supera il
timeout, Claude Code tratta l'errore come non bloccante e la chiamata PASSA.

ANCHE DAL TERMINALE (team 8, 01/12/2026): il freno guarda anche ``Bash`` (voce ``matcher: Bash`` in
``.claude/settings.json``) e applica le stesse regole al SQL che il comando manda al database.
  · Filtro veloce: se nel testo non compaiono ``psql`` o ``supabase`` come parole intere, il comando
    passa subito, senza decisione e senza riga nel registro (``npm run gate``, ``git log``…).
  · Comandi in fila: si divide con ``shlex`` (``;``, ``&&``, ``||``, ``|``, ``&``, a capo); ogni pezzo è
    un comando a sé. In testa si saltano ``NOME=valore``, ``env``, ``command``, ``exec``, ``time``, ``npx`` e gli
    involucri ``timeout``/``gtimeout`` (con la durata), ``nohup``, ``nice``, ``caffeinate``, ``stdbuf``, ``sudo``,
    ``xargs`` (ognuno con le sue opzioni); il comando dopo l'involucro si rilegge. Con ``xargs -I{}`` il SQL
    che arriva dallo stdin non si vede: si ferma.
  · Lanciano il database ``supabase db query …`` e ``psql …``; ``sh``/``bash``/``zsh -c <testo>`` ed
    ``eval <testo>`` si rileggono con le stesse regole. ``grep "supabase db query" docs`` nomina il
    comando senza lanciarlo: passa.
  · ``supabase db push``, ``supabase migration up`` e ``supabase migration repair`` (riscrive la storia delle
    migrazioni): sempre fermati, come ``apply_migration``.
  · ``curl`` verso ``api.supabase.com`` con ``/database/query``: fermato (il SQL passa dalla API e non si
    legge); ogni altro ``curl`` passa.
  · SQL di ``supabase db query``: l'unico argomento senza ``-`` iniziale (non contano i valori di
    ``--db-url``, ``--workdir``, ``-o``/``--output``), oppure il file di ``-f``/``--file`` (percorso
    relativo al ``cwd``). SQL di ``psql``: ``-c``, ``--command=``, ``-f``.
  · Si ferma perché non si legge con certezza: nessun SQL; SQL da ``|`` o da ``<``/``<<`` (heredoc);
    file ``-f`` che non esiste; variabile o accento grave del terminale nel SQL (``$Q``, ``$(…)``);
    virgolette rotte; ``psql`` senza ``-c`` né ``-f``.
  · ``KIDVILLE_FRENO_SQL_SPENTO=1`` spegne anche questa parte.
Resta fuori: uno script con ``DATABASE_URL`` e ogni programma che apre il database per conto suo.
Limiti noti dal terminale: gli script lanciati da file (``bash script.sh``) non si ispezionano; un involucro
non elencato sopra davanti al comando (``ssh``, ``watch``, ``script``…) non si salta; ``--help``/``--version`` e ``psql -l`` si fermano come non
leggibili (accettato). ``supabase db reset`` con ``--linked`` o ``--db-url`` si ferma come una migrazione;
senza (o con ``--local``) tocca il database locale e passa. ``$(…)`` e accenti gravi si rileggono anche
fra virgolette doppie.

Via di fuga per UNA sessione: ``export KIDVILLE_FRENO_SQL_SPENTO=1`` prima di avviare Claude Code.
Test: ``__tests__/architecture/freno-sql-distruttivo.test.ts``.
"""

from __future__ import annotations

import datetime
import json
import os
import pathlib
import re
import shlex
import sys

STRUMENTI_SQL = frozenset({
    "mcp__supabase__execute_sql",
    "mcp__claude_ai_Supabase__execute_sql",
})
STRUMENTI_MIGRAZIONE = frozenset({
    "mcp__supabase__apply_migration",
    "mcp__claude_ai_Supabase__apply_migration",
})

MOSTRA_AL_TITOLARE = (
    "Non si esegue da un agente: mostra l'istruzione esatta al titolare, che la esegue "
    "dall'editor SQL del pannello Supabase, se e quando lo decide. Non cercare un'altra via "
    "(psql, supabase db query, uno script con DATABASE_URL): in produzione ci sono dati reali "
    "di minori."
)

MOTIVO_MIGRAZIONE = (
    "Freno SQL: apply_migration è sempre fermato. La migrazione va in un file di "
    "supabase/migrations/ dentro la PR, con la version presa da date -u +%Y%m%d%H%M%S: la "
    "applica l'integrazione GitHub di Supabase al merge, con la version del file, e il merge lo "
    "fa il titolare. Applicarla anche a mano lascerebbe due righe nello storico."
)

# Parole, numeri, la stringa ridotta a '' e ogni altro carattere da solo.
TOKEN = re.compile(r"[A-Z_][A-Z0-9_$]*|\d+(?:\.\d+)?|''|\S")
PAROLA = re.compile(r"[A-Z_][A-Z0-9_$]*")
DELIMITATORE_DOLLARO = re.compile(r"\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$")

# Gli interruttori che spengono la scatola nera, i registri o tutti i trigger. Si cercano anche
# dentro le stringhe, perché è lì che li mette set_config(): in dubbio si ferma.
# Oltre il piano: il primo argomento di set_config() può essere una E-stringa o fra dollari (i
# delimitatori nel testo diventano spazi), e UPDATE pg_settings equivale a set_config().
INTERRUTTORI = re.compile(
    r"(?:SET_CONFIG\s*\(\s*(?:E|U&)?'?\s*|\bSET\s+(?:LOCAL\s+|SESSION\s+)?)\"?"
    r"(?:(?:REGISTRI|SCATOLA_NERA)\"?\s*\.\s*\"?(?:MANUTENZIONE|SENZA_STORICO)"
    r"|ANNO_CHIUSO\"?\s*\.\s*\"?OBLIO"
    r"|ANNO_PASSAGGIO\"?\s*\.\s*\"?IN_CORSO"
    r"|ANNO_SCOLASTICO\"?\s*\.\s*\"?RIEMPIMENTO"
    r"|SESSION_REPLICATION_ROLE)\b"
    r"|\bUPDATE\s+(?:PG_CATALOG\s*\.\s*)?PG_SETTINGS\b"
    r"|\bDISABLE\s+TRIGGER\b"
    # Le quattro funzioni dell'oblio (PR 3 dell'anno scolastico, Ruling P33): accendono l'interruttore
    # ``anno_chiuso.oblio`` o scrivono con lui acceso. Chiamarle a mano è una scrittura in produzione da
    # mostrare al titolare, anche se la funzione ha l'allowlist dentro. Per nome, con o senza schema e virgolette.
    r"|\bANNO_OBLIO_(?:ATTIVA|SPEGNI|SCRIVI|SVUOTA)(?![A-Z0-9_$])"
)

# Ogni SCRITTURA su ``anno_regole`` (le manopole: ``controlli_rigidi``, ``guardia_attiva``,
# ``dichiarato_transitorio``, ``specchio_alunni_attivo``) e su ``anno_tabelle`` (le colonne che guidano
# il trigger: ``modo``, ``rigida``, ``sede_facoltativa``, ``segue_data``): un ``UPDATE anno_tabelle SET
# rigida = false`` spegne i controlli di una tabella come un interruttore (PR 2 dell'anno scolastico,
# compito 2.4). Anche con un WHERE, con o senza schema e virgolette; si cerca nel ``testo``, quindi anche
# dentro le stringhe eseguite. Un ``SELECT`` passa. Conseguenza voluta: il letterale ``UPDATE anno_regole``
# dentro una stringa di una SELECT si ferma ugualmente (come gli interruttori: in dubbio si ferma).
SCRITTURA_ANNO_SCOLASTICO = re.compile(
    r"\b(?:UPDATE|INSERT\s+INTO|MERGE\s+INTO)\s+(?:ONLY\s+)?"
    r"(?:\"?PUBLIC\"?\s*\.\s*)?\"?ANNO_(?:REGOLE|TABELLE)\"?(?![A-Z0-9_$])"
)

# La sicurezza a livello di riga SPENTA su una tabella (ritocco dalla revisione, 25/10/2026). Si
# cerca nel ``testo`` come gli interruttori: maiuscole già uniformate, commenti già spazi, schema,
# ``ONLY`` e ``IF EXISTS`` irrilevanti (la regola guarda la coda dell'istruzione), e anche dentro
# una stringa — in dubbio si ferma. ``ENABLE`` e ``FORCE`` sono il verso sicuro e non c'entrano;
# ``NO FORCE`` sì: tolto il FORCE, il proprietario della tabella torna a scavalcare le policy.
RLS_SPENTA = re.compile(r"\b(?:DISABLE|NO\s+FORCE)\s+ROW\s+LEVEL\s+SECURITY\b")

# SQL che sta in una STRINGA ma viene eseguito (oltre il piano). Le funzioni si riconoscono dal
# nome seguito da «(», con o senza schema: pg_cron, dblink, query_to_xml.
FUNZIONI_CHE_ESEGUONO = frozenset({
    "SCHEDULE", "SCHEDULE_IN_DATABASE", "ALTER_JOB",
    "DBLINK", "DBLINK_EXEC", "DBLINK_SEND_QUERY",
    "QUERY_TO_XML", "QUERY_TO_XMLSCHEMA", "QUERY_TO_XML_AND_XMLSCHEMA",
})
# I segnaposto di format(): %I, %L, %s, anche nella forma %1$I.
SEGNAPOSTO_FORMAT = re.compile(r"%(?:\d+\$)?-?\d*[sIL]")
# Quanti livelli di SQL dentro una stringa dentro SQL si leggono prima di fermarsi in dubbio.
LIVELLI_MASSIMI = 3

# Parole che dopo UPDATE non possono essere il nome di una tabella: ON UPDATE delle chiavi
# esterne, FOR UPDATE OF, UPDATE OR DELETE dei trigger, ON UPDATE SET NULL.
NON_NOMI = frozenset({"SET", "WHERE", "FROM", "ON", "OF", "OR", "AND", "ONLY", "CASCADE", "RESTRICT", "NO"})


class NonLeggibile(ValueError):
    """Una stringa, un identificatore o un commento non chiuso."""


def registro() -> pathlib.Path:
    radice = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    return pathlib.Path(radice) / ".claude" / ".permessi-auto.log"


def annota(campi: str) -> None:
    """Una riga nel registro locale (escluso da git). Mai il testo della query: può contenere dati.

    Il registro non deve mai rompere il freno: un errore di scrittura si ignora qui, ed è l'unico
    punto del file in cui succede.
    """
    try:
        with registro().open("a", encoding="utf-8") as f:
            f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S}\tFRENO SQL\t{campi}\n")
    except Exception:
        pass


def nega(motivo: str, esito: str, strumento: str, categorie: str = "") -> None:
    annota(f"esito={esito}\tstrumento={strumento}" + (f"\tcategoria={categorie}" if categorie else ""))
    json.dump(
        {
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": motivo,
            }
        },
        sys.stdout,
    )
    sys.stdout.write("\n")
    sys.exit(0)


def _chiusura(sql: str, i: int, chiude: str, barra: bool, cosa: str) -> int:
    """Indice del carattere che chiude la stringa (o l'identificatore) aperta in ``i``."""
    j, n = i + 1, len(sql)
    while j < n:
        if barra and sql[j] == "\\":
            j += 2
            continue
        if sql[j] == chiude:
            if j + 1 < n and sql[j + 1] == chiude:
                j += 2
                continue
            return j
        j += 1
    raise NonLeggibile(f"{cosa} senza la sua chiusura")


def separa(sql: str, stringhe: list[str] | None = None) -> tuple[str, str]:
    """Restituisce (codice, testo), tutti e due in maiuscolo.

    codice: senza commenti, ogni stringa ridotta a ``''``, ogni identificatore fra virgolette
            ridotto a ``IDENTIFICATORE`` e i delimitatori ``$tag$`` tolti — il loro contenuto è il
            corpo di una funzione o di un blocco ``DO``, e lì dentro un ``DELETE`` resta un ``DELETE``;
    testo:  senza commenti e basta, per trovare gli interruttori che stanno dentro una stringa.

    Se si passa ``stringhe``, ci aggiunge, in ordine, il contenuto di ogni stringa (con gli apici
    raddoppiati già ridotti): serve a leggere le stringhe che vengono eseguite (oltre il piano).
    """
    codice: list[str] = []
    testo: list[str] = []
    i, n = 0, len(sql)
    while i < n:
        if sql.startswith("--", i):
            fine = sql.find("\n", i)
            i = n if fine < 0 else fine
            codice.append(" ")
            testo.append(" ")
        elif sql.startswith("/*", i):
            profondita, j = 1, i + 2
            while j < n and profondita:
                if sql.startswith("/*", j):
                    profondita, j = profondita + 1, j + 2
                elif sql.startswith("*/", j):
                    profondita, j = profondita - 1, j + 2
                else:
                    j += 1
            if profondita:
                raise NonLeggibile("un commento /* senza la sua chiusura")
            i = j
            codice.append(" ")
            testo.append(" ")
        elif sql[i] == "'":
            prima = sql[i - 2] if i >= 2 else " "
            barra = i >= 1 and sql[i - 1] in "eE" and not (prima.isalnum() or prima == "_")
            j = _chiusura(sql, i, "'", barra, "una stringa")
            codice.append("''")
            testo.append(sql[i : j + 1])
            if stringhe is not None:
                contenuto = sql[i + 1 : j]
                if barra:
                    contenuto = re.sub(r"\\(.)", r"\1", contenuto)
                stringhe.append(contenuto.replace("''", "'"))
            i = j + 1
        elif sql[i] == '"':
            j = _chiusura(sql, i, '"', False, "un identificatore fra virgolette")
            codice.append(" IDENTIFICATORE ")
            testo.append(sql[i : j + 1])
            i = j + 1
        else:
            dollaro = None
            if sql[i] == "$" and (i == 0 or not (sql[i - 1].isalnum() or sql[i - 1] == "_")):
                dollaro = DELIMITATORE_DOLLARO.match(sql, i)
            if dollaro:
                codice.append(" ")
                testo.append(" ")
                i = dollaro.end()
            else:
                codice.append(sql[i])
                testo.append(sql[i])
                i += 1
    return "".join(codice).upper(), "".join(testo).upper()


def istruzioni(codice: str) -> list[list[tuple[str, int]]]:
    """Le istruzioni separate da ``;``, ognuna come lista di (token, profondità di parentesi)."""
    risultato: list[list[tuple[str, int]]] = []
    for pezzo in codice.split(";"):
        profondita = 0
        con_livello: list[tuple[str, int]] = []
        for t in TOKEN.findall(pezzo):
            if t == ")":
                profondita -= 1
            con_livello.append((t, profondita))
            if t == "(":
                profondita += 1
        if con_livello:
            risultato.append(con_livello)
    return risultato


def _nome(parola: str) -> bool:
    return bool(PAROLA.fullmatch(parola)) and parola not in NON_NOMI


def _set_di_un_update(parole: list[str], i: int) -> int | None:
    """Se ``parole[i]`` è l'UPDATE di ``UPDATE [ONLY] tabella [*] [[AS] alias] SET``, l'indice del
    suo SET; altrimenti None (ON UPDATE, FOR UPDATE, DO UPDATE, GRANT UPDATE, trigger)."""
    if i > 0 and parole[i - 1] == "DO":
        return None
    j = i + 1
    if j < len(parole) and parole[j] == "ONLY":
        j += 1
    if j >= len(parole) or not _nome(parole[j]):
        return None
    j += 1
    while j + 1 < len(parole) and parole[j] == "." and _nome(parole[j + 1]):
        j += 2
    if j < len(parole) and parole[j] == "*":
        j += 1
    if j < len(parole) and parole[j] == "AS":
        j += 1
    if j < len(parole) and _nome(parole[j]):
        j += 1
    return j if j < len(parole) and parole[j] == "SET" else None


def _where_sempre_vero(tok: list[tuple[str, int]], dopo_where: int, livello: int) -> bool:
    """Vero se la condizione che segue il WHERE è solo ``TRUE``, ``NOT FALSE`` o ``N = N``
    (anche fra parentesi): equivale a non avere il WHERE. ``AND``/``OR`` con altro la rendono
    una condizione vera e propria e passa."""
    parole: list[str] = []
    for parola, profondita in tok[dopo_where:]:
        if profondita < livello or (parola == "RETURNING" and profondita == livello):
            break
        if parola not in ("(", ")"):
            parole.append(parola)
    if parole in (["TRUE"], ["NOT", "FALSE"]):
        return True
    return len(parole) == 3 and parole[1] == "=" and parole[0] == parole[2] and parole[0][0].isdigit()


def _where_allo_stesso_livello(tok: list[tuple[str, int]], da: int, livello: int) -> bool:
    for k, (parola, profondita) in enumerate(tok[da:], start=da):
        if profondita < livello:
            return False
        if parola == "WHERE" and profondita == livello:
            return not _where_sempre_vero(tok, k + 1, livello)
    return False


def categoria(tok: list[tuple[str, int]]) -> str | None:
    """La categoria distruttiva di un'istruzione, o None."""
    parole = [t for t, _ in tok]
    for i, (parola, profondita) in enumerate(tok):
        dopo = parole[i + 1] if i + 1 < len(parole) else ""
        prima = parole[i - 1] if i > 0 else ""
        if parola == "DELETE" and dopo == "FROM":
            return "DELETE"
        if parola == "DELETE" and prima == "THEN":  # MERGE … WHEN MATCHED THEN DELETE (oltre il piano)
            return "DELETE"
        if parola == "DROP":
            return "ALTER … DROP" if parole[0] == "ALTER" else "DROP"
        if parola == "TRUNCATE" and parole[0] not in ("GRANT", "REVOKE") and prima not in ("OR", "BEFORE", "AFTER"):
            return "TRUNCATE"
        if parola == "UPDATE":
            dove = _set_di_un_update(parole, i)
            if dove is not None and not _where_allo_stesso_livello(tok, dove, profondita):
                return "UPDATE senza WHERE"
    return None


def esegue_stringhe(parole: list[str]) -> bool:
    """Vero se l'istruzione ESEGUE il contenuto delle sue stringhe (oltre il piano): l'``EXECUTE``
    di PL/pgSQL (non ``EXECUTE FUNCTION``/``PROCEDURE`` di un trigger), pg_cron e dblink, il corpo
    fra apici di un ``DO`` o di una funzione."""
    for i, parola in enumerate(parole):
        dopo = parole[i + 1] if i + 1 < len(parole) else ""
        if parola == "EXECUTE" and dopo not in ("FUNCTION", "PROCEDURE"):
            return True
        if parola in FUNZIONI_CHE_ESEGUONO and dopo == "(":
            return True
        if parola == "AS" and dopo == "''" and parole[0] == "CREATE" and (
                "FUNCTION" in parole or "PROCEDURE" in parole):
            return True
    return parole[0] == "DO" and "''" in parole[1:4]


def unisci(parole: list[str], mie: list[str]) -> str:
    """Le stringhe di un'istruzione, unite come le unirebbero «||» o due stringhe vicine: fra due
    stringhe va «X» quando in mezzo c'è altro (una variabile, quote_ident(…), una virgola fra gli
    argomenti di format()), niente quando c'è solo «||» o uno spazio."""
    pezzi: list[str] = []
    altro = False
    k = 0
    for parola in parole:
        if parola == "''":
            if pezzi and altro:
                pezzi.append(" X ")
            pezzi.append(mie[k])
            k += 1
            altro = False
        elif parola != "|":
            altro = True
    return "".join(pezzi)


def classifica(sql: str, livello: int = 0) -> list[str]:
    """Le categorie distruttive trovate, in ordine e senza doppioni. Vuota = passa."""
    if livello > LIVELLI_MASSIMI:
        raise NonLeggibile(f"più di {LIVELLI_MASSIMI} livelli di SQL dentro una stringa")
    stringhe: list[str] = []
    codice, testo = separa(sql, stringhe)
    trovate: list[str] = []
    if INTERRUTTORI.search(testo):
        trovate.append("interruttore della scatola nera, dei registri o dei trigger")
    if SCRITTURA_ANNO_SCOLASTICO.search(testo):
        trovate.append("scrittura su anno_regole o anno_tabelle (le manopole dell'anno scolastico)")
    if RLS_SPENTA.search(testo):
        trovate.append("sicurezza a livello di riga spenta (DISABLE o NO FORCE ROW LEVEL SECURITY)")
    prossima = 0
    for tok in istruzioni(codice):
        c = categoria(tok)
        if c:
            trovate.append(c)
        parole = [t for t, _ in tok]
        mie = stringhe[prossima : prossima + parole.count("''")]
        prossima += len(mie)
        if mie and esegue_stringhe(parole):
            eseguito = SEGNAPOSTO_FORMAT.sub(" X ", unisci(parole, mie))
            try:
                dentro = classifica(eseguito, livello + 1)
            except NonLeggibile as errore:
                raise NonLeggibile(f"{errore}, nel SQL che una stringa esegue") from None
            trovate.extend(f"{d} dentro una stringa eseguita" for d in dentro)
    if prossima != len(stringhe):
        raise NonLeggibile("le stringhe trovate non tornano col codice")
    return list(dict.fromkeys(trovate))


# --- Comandi del terminale (Bash) ---------------------------------------------------------------

# Il filtro veloce: senza una di queste parole intere il comando non riguarda il database.
PAROLE_DATABASE = re.compile(r"(?<![\w-])(?:psql|supabase)(?![\w-])")
ASSEGNAZIONE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
# Parole che stanno davanti al comando vero, con opzioni proprie (senza valore).
PREFISSI_CON_OPZIONI = frozenset({"env", "command", "time", "npx"})
# Comandi «involucro» che ne lanciano un altro (F1, ondata finale del team 8): per ognuno le opzioni
# che vogliono un valore staccato e quante parole libere (la durata di ``timeout``) si saltano.
INVOLUCRI = {
    "timeout": (frozenset({"-k", "-s", "--kill-after", "--signal"}), 1),
    "gtimeout": (frozenset({"-k", "-s", "--kill-after", "--signal"}), 1),
    "nohup": (frozenset(), 0),
    "nice": (frozenset({"-n", "--adjustment"}), 0),
    "caffeinate": (frozenset({"-t", "-w"}), 0),
    "stdbuf": (frozenset({"-i", "-o", "-e", "--input", "--output", "--error"}), 0),
    "sudo": (frozenset({"-u", "-g", "-h", "-p", "-C", "-D", "-R", "-r", "-t", "-T", "-U", "--user", "--group",
                        "--host", "--prompt", "--chdir", "--role", "--type", "--other-user", "--close-from",
                        "--chroot"}), 0),
    "xargs": (frozenset({"-n", "-L", "-P", "-s", "-d", "-E", "-a", "-I", "-J", "--max-args", "--max-procs",
                         "--delimiter", "--arg-file", "--max-chars", "--max-lines", "--eof"}), 0),
}
PAROLE_DI_CONTROLLO = frozenset({"do", "then", "else", "elif", "if", "while", "until", "!", "{", "exec"})
SEPARATORI = frozenset({";", "&&", "||", "|", "&", "\n", "(", ")", "`", "$"})
REDIREZIONI_IN_ENTRATA = frozenset({"<", "<<", "<<<", "<&"})
REDIREZIONI_IN_USCITA = frozenset({">", ">>", ">&", "&>", ">|"})
SHELL = frozenset({"sh", "bash", "zsh"})
# Opzioni di ``supabase`` che vogliono un valore: il valore non è il SQL.
SUPABASE_CON_VALORE = frozenset({"--db-url", "--workdir", "-o", "--output", "--profile", "--network-id",
                                 "--dns-resolver"})
VARIABILE_DEL_TERMINALE = re.compile(r"\$[A-Za-z_{(]|`")
DA_ALTROVE = "il SQL arriva da un'altra parte: scrivilo fra virgolette nel comando"


def _nome_comando(parola: str) -> str:
    return os.path.basename(parola)


def _salta_involucro(pezzo: list[str]) -> tuple[list[str], str]:
    """Toglie l'involucro in testa (``timeout 20``, ``sudo -u x``, ``xargs -n 1``…) e restituisce il
    comando che resta, più, per ``xargs``, la parola che al suo posto mette il testo letto dallo
    stdin (``{}`` o quella di ``-I``/``-J``; stringa vuota se non c'è)."""
    nome = _nome_comando(pezzo[0])
    con_valore, libere = INVOLUCRI[nome]
    resto = pezzo[1:]
    segnaposto = ""
    while resto and resto[0].startswith("-") and resto[0] != "-":
        opzione = resto[0]
        resto = resto[1:]
        if opzione == "--":
            break
        if nome == "xargs":
            if opzione in ("-I", "-J") and resto:
                if resto[:2] == ["{", "}"]:  # shlex separa «{}» in due parole
                    segnaposto, resto = "{}", resto[2:]
                else:
                    segnaposto, resto = resto[0], resto[1:]
                continue
            if opzione[:2] in ("-I", "-J") and len(opzione) > 2:
                segnaposto = opzione[2:]
            elif opzione == "-i" or opzione == "--replace":
                segnaposto = "{}"
            elif opzione.startswith(("-i", "--replace=")) and len(opzione) > 2:
                segnaposto = opzione.split("=", 1)[1] if "=" in opzione else opzione[2:]
        if opzione in con_valore and resto:
            resto = resto[1:]
    for _ in range(libere):
        if resto and not resto[0].startswith("-"):
            resto = resto[1:]
    return resto, segnaposto


def _sostituzioni(comando: str) -> list[str]:
    """I testi dentro ``$(…)`` e ``…`` (accento grave) del comando, anche fra virgolette doppie, dove
    la divisione in parole non li vede come comandi."""
    trovati: list[str] = []
    i = 0
    while True:
        i = comando.find("$(", i)
        if i < 0:
            break
        profondita, j = 1, i + 2
        while j < len(comando) and profondita:
            profondita += {"(": 1, ")": -1}.get(comando[j], 0)
            j += 1
        trovati.append(comando[i + 2 : j - 1 if profondita == 0 else j])
        i += 2
    pezzi = comando.split("`")
    trovati.extend(pezzi[k] for k in range(1, len(pezzi), 2))
    return [t for t in trovati if PAROLE_DATABASE.search(t)]


def _comandi(comando: str, livello: int = 0) -> list[tuple[list[str], bool]]:
    """I comandi semplici di una riga del terminale, come (parole, preceduto da ``|``).

    Solo se compare ``psql`` o ``supabase``; altrimenti lista vuota. ``bash -c``, ``sh -c``,
    ``zsh -c`` ed ``eval`` si rileggono qui dentro."""
    if not PAROLE_DATABASE.search(comando):
        return []
    if livello > LIVELLI_MASSIMI:
        raise NonLeggibile(f"più di {LIVELLI_MASSIMI} livelli di comando dentro un comando")
    dentro = _sostituzioni(comando)
    lessico = shlex.shlex(comando, posix=True, punctuation_chars=True)
    lessico.whitespace = " \t\r"
    lessico.commenters = ""
    try:
        parole = list(lessico)
    except ValueError:
        raise NonLeggibile("le virgolette del comando non si chiudono") from None

    pezzi: list[tuple[list[str], bool]] = []
    corrente: list[str] = []
    da_pipe = False
    for parola in parole + [";"]:
        if parola in SEPARATORI:
            if corrente:
                pezzi.append((corrente, da_pipe))
            corrente = []
            da_pipe = parola == "|"
        else:
            corrente.append(parola)
    risultato: list[tuple[list[str], bool]] = []
    for testo in dentro:
        risultato.extend(_comandi(testo, livello + 1))
    for pezzo, da_pipe in pezzi:
        segnaposto = ""
        while pezzo:
            primo = pezzo[0]
            if ASSEGNAZIONE.match(primo) or primo in PAROLE_DI_CONTROLLO:
                pezzo = pezzo[1:]
            elif _nome_comando(primo) in INVOLUCRI:
                pezzo, trovato = _salta_involucro(pezzo)
                segnaposto = trovato or segnaposto
            elif _nome_comando(primo) in PREFISSI_CON_OPZIONI:
                pezzo = pezzo[1:]
                while pezzo and pezzo[0].startswith("-"):
                    pezzo = pezzo[1:]
            else:
                break
        if not pezzo:
            continue
        nome, argomenti = _nome_comando(pezzo[0]), pezzo[1:]
        if segnaposto and nome in ("supabase", "psql") and (
                any(segnaposto in a for a in argomenti) or segnaposto in "".join(argomenti)):
            pezzo = pezzo + ["<", "-"]  # xargs: il SQL arriva dallo stdin e dalla riga non si vede
            argomenti = pezzo[1:]
        if nome in SHELL:
            for i, a in enumerate(argomenti):
                if re.fullmatch(r"-[A-Za-z]*c[A-Za-z]*", a):
                    if i + 1 >= len(argomenti):
                        raise NonLeggibile(f"{nome} -c senza il testo da eseguire")
                    risultato.extend(_comandi(argomenti[i + 1], livello + 1))
                    break
        elif nome == "eval":
            risultato.extend(_comandi(" ".join(argomenti), livello + 1))
        else:
            risultato.append((pezzo, da_pipe))
    return risultato


def _senza_redirezioni(argomenti: list[str]) -> tuple[list[str], bool]:
    """Toglie le redirezioni (``> file``, ``2>&1``); dice se ce n'è una che porta SQL in ingresso."""
    pulito: list[str] = []
    entrata = False
    i = 0
    while i < len(argomenti):
        a = argomenti[i]
        dopo = argomenti[i + 1] if i + 1 < len(argomenti) else ""
        if a.isdigit() and (dopo in REDIREZIONI_IN_ENTRATA or dopo in REDIREZIONI_IN_USCITA):
            i += 1
        elif a in REDIREZIONI_IN_ENTRATA:
            entrata = True
            i += 2
        elif a in REDIREZIONI_IN_USCITA:
            i += 2
        else:
            pulito.append(a)
            i += 1
    return pulito, entrata


def _leggi_file(percorso: str, cartella: str) -> str:
    if percorso == "-":
        raise NonLeggibile(DA_ALTROVE)
    completo = pathlib.Path(os.path.expanduser(percorso))
    if not completo.is_absolute():
        completo = pathlib.Path(cartella) / completo
    try:
        return completo.read_text(encoding="utf-8")
    except Exception:
        raise NonLeggibile("il file del SQL non esiste o non si legge") from None


def _da_supabase(argomenti: list[str]) -> tuple[list[str], list[str]]:
    """(parole senza trattino, file di -f/--file) di un comando ``supabase``."""
    libere: list[str] = []
    file: list[str] = []
    i = 0
    while i < len(argomenti):
        a = argomenti[i]
        if a in ("-f", "--file"):
            if i + 1 >= len(argomenti):
                raise NonLeggibile("l'opzione -f senza il nome del file")
            file.append(argomenti[i + 1])
            i += 2
        elif a.startswith("--file="):
            file.append(a[len("--file="):])
            i += 1
        elif a in SUPABASE_CON_VALORE:
            i += 2
        elif a.startswith("-"):
            i += 1
        else:
            libere.append(a)
            i += 1
    return libere, file


def migrazione_nel_comando(comando: str) -> bool:
    """Vero se il comando lancia ``supabase db push``, ``migration up`` o ``migration repair``."""
    for parole, _ in _comandi(comando):
        if _nome_comando(parole[0]) != "supabase":
            continue
        libere, _ = _da_supabase(_senza_redirezioni(parole[1:])[0])
        if libere[:2] in (["db", "push"], ["migration", "up"], ["migration", "repair"]):
            return True
    return False


def reset_remoto_nel_comando(comando: str) -> bool:
    """Vero se il comando lancia ``supabase db reset`` contro un database remoto (``--linked`` o
    ``--db-url``): azzera tutto. Senza queste opzioni (o con ``--local``) tocca solo il database locale."""
    for parole, _ in _comandi(comando):
        if _nome_comando(parole[0]) != "supabase":
            continue
        argomenti = _senza_redirezioni(parole[1:])[0]
        if _da_supabase(argomenti)[0][:2] == ["db", "reset"] and any(
                a == "--linked" or a == "--db-url" or a.startswith("--db-url=") for a in argomenti):
            return True
    return False


def api_sql_nel_comando(comando: str) -> bool:
    """Vero se il comando è un ``curl`` verso la API di Supabase che esegue SQL
    (``api.supabase.com`` … ``/database/query``): il SQL non si legge. Ogni altro ``curl`` passa."""
    for parole, _ in _comandi(comando):
        if _nome_comando(parole[0]) == "curl" and any(
                "api.supabase.com" in a and "/database/query" in a for a in parole[1:]):
            return True
    return False


def sql_nel_comando(comando: str, cartella: str) -> list[str] | None:
    """I testi SQL che il comando manda al database; ``None`` se il comando non lancia il database.

    Solleva ``NonLeggibile`` se lo lancia ma il SQL non si legge con certezza."""
    testi: list[str] = []
    lanciato = False
    for parole, da_pipe in _comandi(comando):
        nome = _nome_comando(parole[0])
        argomenti, da_entrata = _senza_redirezioni(parole[1:])
        dalla_riga: list[str] = []
        da_file: list[str] = []
        if nome == "supabase":
            libere, da_file = _da_supabase(argomenti)
            if libere[:2] != ["db", "query"]:
                continue
            dalla_riga = libere[2:]
        elif nome == "psql":
            i = 0
            while i < len(argomenti):
                a = argomenti[i]
                lungo = re.fullmatch(r"--(command|file)=(.*)", a, re.DOTALL)
                gruppo = re.fullmatch(r"-[A-Za-z]*([cf])", a)  # -c, -f, anche in gruppo (-Atc)
                attaccato = re.fullmatch(r"-([cf])(.+)", a, re.DOTALL)  # -c"SELECT 1"
                if lungo:
                    (dalla_riga if lungo.group(1) == "command" else da_file).append(lungo.group(2))
                elif a in ("--command", "--file") or gruppo:
                    if i + 1 >= len(argomenti):
                        raise NonLeggibile(f"l'opzione {a} senza il suo valore")
                    comanda = a == "--command" or (gruppo is not None and gruppo.group(1) == "c")
                    (dalla_riga if comanda else da_file).append(argomenti[i + 1])
                    i += 1
                elif attaccato:
                    (dalla_riga if attaccato.group(1) == "c" else da_file).append(attaccato.group(2))
                i += 1
        else:
            continue
        lanciato = True
        if da_entrata or (da_pipe and not dalla_riga and not da_file):
            raise NonLeggibile(DA_ALTROVE)
        if not dalla_riga and not da_file:
            raise NonLeggibile(DA_ALTROVE if nome == "supabase" else "psql senza -c né -f: il SQL non si vede")
        for testo in dalla_riga:
            if VARIABILE_DEL_TERMINALE.search(testo):
                raise NonLeggibile("la query contiene una variabile del terminale")
            testi.append(testo)
        for percorso in da_file:
            testi.append(_leggi_file(percorso, cartella))
    return testi if lanciato else None


def _bash(richiesta: dict, in_dubbio: str) -> None:
    """Il ramo ``Bash``: ferma ciò che lancia il database con SQL distruttivo o non leggibile."""
    ingresso = richiesta.get("tool_input")
    comando = ingresso.get("command") if isinstance(ingresso, dict) else None
    if not isinstance(comando, str) or not comando.strip():
        sys.exit(0)
    cartella = str(richiesta.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd())
    try:
        if migrazione_nel_comando(comando):
            nega(MOTIVO_MIGRAZIONE, "negato", "Bash", "migrazione")
        if reset_remoto_nel_comando(comando):
            nega("Freno SQL: supabase db reset con --linked o --db-url azzera il database remoto: lo fa "
                 "solo il titolare, dal pannello Supabase. " + MOSTRA_AL_TITOLARE, "negato", "Bash", "db reset")
        if api_sql_nel_comando(comando):
            nega("Freno SQL: curl verso api.supabase.com/…/database/query: il SQL passa dalla API e non si legge. "
                 + MOSTRA_AL_TITOLARE, "negato", "Bash", "API database/query")
        testi = sql_nel_comando(comando, cartella)
        if testi is None:
            sys.exit(0)
        trovate: list[str] = []
        for testo in testi:
            trovate.extend(classifica(testo))
    except NonLeggibile as errore:
        nega(f"Freno SQL: {errore}, quindi non si sa dove finisce l'istruzione." + in_dubbio,
             "non-leggibile", "Bash")
        return
    trovate = list(dict.fromkeys(trovate))
    if trovate:
        nega("Freno SQL: istruzione distruttiva fermata (" + "; ".join(trovate) + "). " + MOSTRA_AL_TITOLARE,
             "negato", "Bash", ",".join(trovate))
    annota("esito=passato\tstrumento=Bash")
    sys.exit(0)


def main() -> None:
    if os.environ.get("KIDVILLE_FRENO_SQL_SPENTO") == "1":
        annota("esito=spento\tKIDVILLE_FRENO_SQL_SPENTO=1")
        sys.exit(0)

    in_dubbio = " In dubbio si ferma. " + MOSTRA_AL_TITOLARE
    try:
        richiesta = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    except Exception as errore:
        nega(f"Freno SQL: l'input dell'hook non si legge ({type(errore).__name__})." + in_dubbio,
             "input-non-leggibile", "?")
        return
    if not isinstance(richiesta, dict):
        nega("Freno SQL: l'input dell'hook non è un oggetto JSON." + in_dubbio, "input-non-leggibile", "?")
        return

    strumento = str(richiesta.get("tool_name") or "")
    if strumento == "Bash":
        _bash(richiesta, in_dubbio)
        return
    if strumento in STRUMENTI_MIGRAZIONE:
        nega(MOTIVO_MIGRAZIONE, "negato", strumento, "apply_migration")
    if strumento not in STRUMENTI_SQL:
        annota(f"esito=ignorato\tstrumento={strumento}")
        sys.exit(0)

    ingresso = richiesta.get("tool_input")
    query = ingresso.get("query") if isinstance(ingresso, dict) else None
    if not isinstance(query, str) or not query.strip():
        nega("Freno SQL: la query non si legge dall'input." + in_dubbio, "query-assente", strumento)
        return

    try:
        trovate = classifica(query)
    except NonLeggibile as errore:
        nega(f"Freno SQL: {errore}, quindi non si sa dove finisce l'istruzione." + in_dubbio,
             "non-leggibile", strumento)
        return

    if trovate:
        nega("Freno SQL: istruzione distruttiva fermata (" + "; ".join(trovate) + "). " + MOSTRA_AL_TITOLARE,
             "negato", strumento, ",".join(trovate))

    annota(f"esito=passato\tstrumento={strumento}")
    sys.exit(0)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as errore:  # fail-CLOSED: un freno rotto non lascia passare un DROP
        nega(f"Freno SQL: errore interno dell'hook ({type(errore).__name__}). In dubbio si ferma. "
             + MOSTRA_AL_TITOLARE, "errore-interno", "?")
