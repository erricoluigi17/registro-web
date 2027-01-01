// @vitest-environment node
/**
 * NIENTE ROTELLINE. Le attese di Kidville sono `Puntini` e `Scheletro` (`src/components/marchio/`):
 * una rotellina generica non deve tornare.
 *
 * `DA_FARE` è l'elenco dei file ancora da sistemare. Si accorcia a ogni lotto e alla fine è vuoto:
 * per questo il controllo fallisce sia se un file fuori elenco ha una rotellina, sia se un file
 * dell'elenco non ne ha più (va tolto, o l'elenco diventa un lasciapassare).
 *
 * Si legge il testo dei file, commenti compresi: anche un commento che nomina la classe conta.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const RADICE = process.cwd()
const ROTELLINA = /animate-spin|<Loader2/

const DA_FARE: readonly string[] = [
  'src/app/(dashboard)/admin/armadietto/page.tsx',
  'src/app/(dashboard)/admin/avvisi/[id]/page.tsx',
  'src/app/(dashboard)/admin/avvisi/page.tsx',
  'src/app/(dashboard)/admin/compiti/page.tsx',
  'src/app/(dashboard)/admin/diary/page.tsx',
  'src/app/(dashboard)/admin/forms/builder/page.tsx',
  'src/app/(dashboard)/admin/merchandise/page.tsx',
  'src/app/(dashboard)/admin/messaggi/page.tsx',
  'src/app/(dashboard)/admin/modulistica/page.tsx',
  'src/app/(dashboard)/admin/protocolli/page.tsx',
  'src/app/(dashboard)/admin/students/[id]/page.tsx',
  'src/app/(dashboard)/admin/students/page.tsx',
  'src/app/(dashboard)/admin/students/sezioni/[id]/page.tsx',
  'src/app/(dashboard)/parent/avvisi/page.tsx',
  'src/app/(dashboard)/parent/chat/page.tsx',
  'src/app/(dashboard)/parent/compiti/page.tsx',
  'src/app/(dashboard)/parent/diary/page.tsx',
  'src/app/(dashboard)/parent/gallery/page.tsx',
  'src/app/(dashboard)/parent/lezioni/page.tsx',
  'src/app/(dashboard)/parent/locker/page.tsx',
  'src/app/(dashboard)/parent/mensa/page.tsx',
  'src/app/(dashboard)/parent/modulistica/page.tsx',
  'src/app/(dashboard)/parent/news/[id]/page.tsx',
  'src/app/(dashboard)/parent/news/digest/[id]/page.tsx',
  'src/app/(dashboard)/parent/news/digest/page.tsx',
  'src/app/(dashboard)/parent/news/page.tsx',
  'src/app/(dashboard)/parent/onboarding/page.tsx',
  'src/app/(dashboard)/parent/page.tsx',
  'src/app/(dashboard)/parent/profilo/page.tsx',
  'src/app/(dashboard)/parent/votazioni/page.tsx',
  'src/app/(dashboard)/teacher/attendance/page.tsx',
  'src/app/(dashboard)/teacher/avvisi/page.tsx',
  'src/app/(dashboard)/teacher/chat/page.tsx',
  'src/app/(dashboard)/teacher/diary/page.tsx',
  'src/app/(dashboard)/teacher/gallery/page.tsx',
  'src/app/(dashboard)/teacher/locker/page.tsx',
  'src/app/(dashboard)/teacher/mensa/page.tsx',
  'src/app/(dashboard)/teacher/modulistica/page.tsx',
  'src/app/(dashboard)/teacher/primaria/[sectionId]/compiti/page.tsx',
  'src/app/(dashboard)/teacher/settings/locker/page.tsx',
  'src/app/(dashboard)/teacher/tasks/page.tsx',
  'src/components/features/account/CambiaPasswordCard.tsx',
  'src/components/features/admin/AlunniArchiviatiView.tsx',
  'src/components/features/admin/AlunniInArrivoView.tsx',
  'src/components/features/admin/BulkAssignBar.tsx',
  'src/components/features/admin/CodiciFiscaliDaVerificare.tsx',
  'src/components/features/admin/EliminaDefinitivoDialog.tsx',
  'src/components/features/admin/FamilyRegistryManager.tsx',
  'src/components/features/admin/ImportExportClient.tsx',
  'src/components/features/admin/LiberaSpazioDialog.tsx',
  'src/components/features/admin/ParentDetailPanel.tsx',
  'src/components/features/admin/SectionsView.tsx',
  'src/components/features/admin/SezioniMultiSelect.tsx',
  'src/components/features/admin/StaffDetailPanel.tsx',
  'src/components/features/admin/StudentDetailPanel.tsx',
  'src/components/features/admin/ZonaPericolosaStaff.tsx',
  'src/components/features/admin/forms/rankings/RankingAdjustModal.tsx',
  'src/components/features/admin/forms/rankings/RankingTable.tsx',
  'src/components/features/admin/forms/submissions/SubmissionsTable.tsx',
  'src/components/features/admin/home/PreparaAnnoProssimo.tsx',
  'src/components/features/admin/iscrizioni/CandidatureInsegnanti.tsx',
  'src/components/features/admin/iscrizioni/ElencoClassi.tsx',
  'src/components/features/admin/iscrizioni/ModuliInviabili.tsx',
  'src/components/features/admin/iscrizioni/ModuliRicevuti.tsx',
  'src/components/features/admin/iscrizioni/RinviaCredenziali.tsx',
  'src/components/features/admin/legami/DialogoAggiungiLegame.tsx',
  'src/components/features/admin/legami/DialogoScollega.tsx',
  'src/components/features/admin/legami/GestoreLegami.tsx',
  'src/components/features/admin/messaggi/DocentiSenzaNotifiche.tsx',
  'src/components/features/admin/messaggi/RegistroVigilanza.tsx',
  'src/components/features/admin/messaggi/ThreadSospensioneBanner.tsx',
  'src/components/features/admin/moderazione/SegnalazioniPanel.tsx',
  'src/components/features/admin/pagamenti/FatturaButton.tsx',
  'src/components/features/admin/pagamenti/GeneratoreCategoria.tsx',
  'src/components/features/admin/pagamenti/RiepilogoImportDialog.tsx',
  'src/components/features/admin/pagamenti/SospensioneToggle.tsx',
  'src/components/features/admin/personale/DatiDocumentoForm.tsx',
  'src/components/features/admin/personale/PratichePersonale.tsx',
  'src/components/features/admin/personale/ScadenzeDocumenti.tsx',
  'src/components/features/admin/primaria/FascicoloAuditViewer.tsx',
  'src/components/features/admin/settings/OblioPanel.tsx',
  'src/components/features/admin/settings/RichiesteCancellazionePanel.tsx',
  'src/components/features/admin/settings/SchoolsPanel.tsx',
  'src/components/features/admin/settings/StaffPanel.tsx',
  'src/components/features/admin/storici/StoriciPanel.tsx',
  'src/components/features/avvisi/AvvisoDetailsContent.tsx',
  'src/components/features/avvisi/AvvisoForm.tsx',
  'src/components/features/chat/ChatInput.tsx',
  'src/components/features/chat/ChatMessageArea.tsx',
  'src/components/features/forms/FieldRenderer.tsx',
  'src/components/features/gallery/DialogoEliminaMedia.tsx',
  'src/components/features/gallery/ProgrammateDialoghi.tsx',
  'src/components/features/gallery/PulsantiCardMedia.tsx',
  'src/components/features/media/ComandiMedia.tsx',
  'src/components/features/parent/forms/OtpEmailModal.tsx',
  'src/components/features/parent/forms/OtpSignatureModal.tsx',
  'src/components/features/parent/forms/WizardContainer.tsx',
  'src/components/features/parent/mensa/MensaCalendar.tsx',
  'src/components/features/public/AnagraficaPersonaleWizard.tsx',
  'src/components/features/public/CandidaturaInsegnanteWizard.tsx',
  'src/components/features/public/EnrollmentWizard.tsx',
  'src/components/features/public/wizard/pezzi-wizard-pubblico.tsx',
  'src/components/features/teacher/StudentAttendanceRow.tsx',
  'src/components/features/teacher/anagrafica/SchedaAlunnoLettura.tsx',
  'src/components/features/teacher/attendance/AppelloGiornaliero.tsx',
  'src/components/features/teacher/attendance/MonthlyAttendanceTable.tsx',
  'src/components/features/teacher/diary/DiaryEventEditor.tsx',
  'src/components/features/votazioni/genitore/SchedeVotazione.tsx',
  'src/components/providers/BiometricGate.tsx',
  'src/components/ui/StatoElenco.tsx',
]

function sorgenti(cartella: string, raccolti: string[] = []): string[] {
  for (const voce of fs.readdirSync(cartella, { withFileTypes: true })) {
    const percorso = path.join(cartella, voce.name)
    if (voce.isDirectory()) sorgenti(percorso, raccolti)
    else if (/\.(tsx?|css)$/.test(voce.name)) raccolti.push(percorso)
  }
  return raccolti
}

const letti = sorgenti(path.join(RADICE, 'src'))
const conRotellina = letti
  .filter((f) => ROTELLINA.test(fs.readFileSync(f, 'utf8')))
  .map((f) => path.relative(RADICE, f).split(path.sep).join('/'))
  .sort()

describe('niente rotelline', () => {
  it('legge davvero il codice (un controllo che non legge niente è sempre verde)', () => {
    expect(letti.length).toBeGreaterThanOrEqual(500)
  })

  it('riconosce le due forme di rotellina', () => {
    expect(ROTELLINA.test('<span className="animate-spin" />')).toBe(true)
    expect(ROTELLINA.test('<Loader2 size={16} />')).toBe(true)
    expect(ROTELLINA.test('<Puntini />')).toBe(false)
  })

  it('nessun file fuori elenco ha una rotellina: si usano Puntini o Scheletro', () => {
    expect(conRotellina.filter((f) => !DA_FARE.includes(f))).toEqual([])
  })

  it('ogni file in elenco ne ha ancora una: quelli sistemati si tolgono', () => {
    expect(DA_FARE.filter((f) => !conRotellina.includes(f))).toEqual([])
  })
})
