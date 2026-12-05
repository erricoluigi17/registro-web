#!/bin/sh
# Apre e legge le fermate del team Registro nell'app Oggi («Da approvare»), dal motore in uso sul Mac di Luigi.
# Uso: scripts/fermata-oggi.sh apri --tipo strada|piano|unione|dati --pratica <nome> --riassunto "..." [--consiglio "..."] [--giro N]
#      scripts/fermata-oggi.sh leggi|attendi|supera <id> [--secondi N]
# Uscita: 0 fatto o risposta arrivata; 3 ancora aperta; 4 superata o inesistente; 1 o 2 il motore non risponde:
# in quel caso il comando /registro ripiega sulla domanda in chat. Non scrive mai niente nel database né nel codice.
MOTORE="${OGGI_MOTORE:-$HOME/Developer/kidville-oggi/motore}"
[ -d "$MOTORE" ] || { echo "motore di Oggi non trovato" >&2; exit 2; }
cd "$MOTORE" || exit 2
exec /usr/bin/python3 -m fermate_registro "$@"
