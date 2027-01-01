import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { ChatMessageArea, type ChatMessage } from '@/components/features/chat/ChatMessageArea';
import css from '@/components/features/chat/ChatMessageArea.module.css';

/**
 * La bolla MIA e NUOVA si apre una volta, poi la spunta. Lo storico, i messaggi ricevuti, i ricarichi
 * e le pagine più vecchie no. «Nuova» si decide qui e non sulla risposta 201: la GET silenziosa e la
 * 201 arrivano in qualunque ordine, e il messaggio è uno solo.
 */

const IO = 'gen-1';
const LEI = 'doc-1';

beforeEach(() => {
    // jsdom non implementa scrollIntoView: gli effetti di scorrimento lo chiamano.
    Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

function msg(n: number, mittente: string = IO, extra: Partial<ChatMessage> = {}): ChatMessage {
    return {
        id: `m-${n}`,
        thread_id: 'th-1',
        sender_id: mittente,
        content: `Messaggio ${n}`,
        attachment_url: null,
        attachment_type: null,
        read_at: '2026-09-14T08:00:00.000Z',
        created_at: `2026-09-01T08:${String(n).padStart(2, '0')}:00.000Z`,
        ...extra,
    };
}

function area(messages: ChatMessage[], loading = false) {
    return (
        <ChatMessageArea
            currentUserId={IO}
            otherUserName="Dora"
            firstUnreadId={null}
            messages={messages}
            loading={loading}
            azioniFoto="genitore"
        />
    );
}

const bolla = (n: number) => screen.getByText(`Messaggio ${n}`).parentElement as HTMLElement;
const spunta = (n: number) => bolla(n).querySelector('[role="img"]') as HTMLElement;
const inMovimento = (container: HTMLElement) => container.querySelectorAll(`.${css.bolla}`).length;

/** jsdom non anima: la fine dell'animazione si dice a mano, coi due nomi che React può ascoltare. */
function finisci(el: HTMLElement) {
    act(() => {
        fireEvent.animationEnd(el);
        fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true }));
    });
}

describe('la bolla del messaggio inviato', () => {
    it('lo storico, al montaggio e dopo il caricamento, non si muove', () => {
        const storico = [msg(1), msg(2, LEI), msg(3)];
        const { container, rerender } = render(area([], true));
        rerender(area(storico));
        expect(inMovimento(container)).toBe(0);
    });

    it('il mio messaggio appena confermato si apre, e con lui la sua spunta', () => {
        const prima = [msg(1), msg(2, LEI)];
        const { container, rerender } = render(area(prima));
        rerender(area([...prima, msg(3)]));

        expect(inMovimento(container)).toBe(1);
        expect(bolla(3)).toHaveClass(css.bolla);
        expect(spunta(3)).toHaveClass(css.spunta);
        expect(bolla(1)).not.toHaveClass(css.bolla);
        expect(screen.getAllByText('Messaggio 3').length).toBe(1);
    });

    it('un messaggio ricevuto non si muove', () => {
        const prima = [msg(1)];
        const { container, rerender } = render(area(prima));
        rerender(area([...prima, msg(2, LEI)]));
        expect(inMovimento(container)).toBe(0);
    });

    it('entra una volta: finita la spunta, un ricarico della stessa lista non la rifà', () => {
        const { container, rerender } = render(area([msg(1)]));
        rerender(area([msg(1), msg(2)]));

        // La fine della sola bolla non basta: la spunta deve ancora comparire.
        finisci(bolla(2));
        expect(spunta(2)).toHaveClass(css.spunta);

        finisci(spunta(2));
        expect(inMovimento(container)).toBe(0);
        rerender(area([msg(1), msg(2, IO, { delivered_at: '2026-09-14T08:01:00.000Z' })]));
        expect(inMovimento(container)).toBe(0);
    });

    it('un aggiornamento mentre entra (le spunte) non la interrompe', () => {
        const { rerender } = render(area([msg(1)]));
        rerender(area([msg(1), msg(2)]));
        rerender(area([msg(1), msg(2, IO, { delivered_at: '2026-09-14T08:01:00.000Z' })]));
        expect(bolla(2)).toHaveClass(css.bolla);
    });

    it('le pagine più vecchie, in testa, non si muovono', () => {
        const { container, rerender } = render(area([msg(5), msg(6, LEI)]));
        rerender(area([msg(1), msg(2), msg(5), msg(6, LEI)]));
        expect(inMovimento(container)).toBe(0);
    });

    it('il primo messaggio di una conversazione vuota si apre', () => {
        const { container, rerender } = render(area([]));
        rerender(area([msg(1)]));
        expect(inMovimento(container)).toBe(1);
    });

    it('una conversazione che era vuota e si riempie tutta insieme non si muove', () => {
        const { container, rerender } = render(area([]));
        rerender(area([msg(1), msg(2, LEI), msg(3)]));
        expect(inMovimento(container)).toBe(0);
    });

    it('un’altra conversazione, col suo caricamento, non si muove', () => {
        const { container, rerender } = render(area([msg(1)]));
        rerender(area([], true));
        rerender(area([msg(7, IO, { thread_id: 'th-2' }), msg(8, IO, { thread_id: 'th-2' })]));
        expect(inMovimento(container)).toBe(0);
    });

    it('si apre anche se nel frattempo è arrivata una risposta più recente', () => {
        const { rerender } = render(area([msg(1), msg(3, LEI)]));
        rerender(area([msg(1), msg(2), msg(3, LEI)]));
        expect(bolla(2)).toHaveClass(css.bolla);
    });
});
