/**
 * PatternFly v6 Table Web Components
 *
 * Light DOM elements that render using pf-v6-c-table CSS classes from the
 * global PatternFly stylesheet. Based on PFE4 pf-table prior art.
 *
 * Elements: pf-v6-table, pf-v6-thead, pf-v6-tbody, pf-v6-tr, pf-v6-th, pf-v6-td
 *
 * @example
 * ```html
 * <pf-v6-table aria-label="Example">
 *   <pf-v6-thead>
 *     <pf-v6-tr>
 *       <pf-v6-th sortable>Name</pf-v6-th>
 *       <pf-v6-th>Value</pf-v6-th>
 *     </pf-v6-tr>
 *   </pf-v6-thead>
 *   <pf-v6-tbody>
 *     <pf-v6-tr expandable>
 *       <pf-v6-td>Row 1</pf-v6-td>
 *       <pf-v6-td>Data</pf-v6-td>
 *       <div slot="expansion">Expanded content here</div>
 *     </pf-v6-tr>
 *   </pf-v6-tbody>
 * </pf-v6-table>
 * ```
 */

import { LitElement, html, nothing } from 'lit';
import { customElement } from 'lit/decorators/custom-element.js';
import { property } from 'lit/decorators/property.js';
import { state } from 'lit/decorators/state.js';

// --- Events ---

export class RequestSortEvent extends Event {
    constructor(
        public column: PfV6Th,
        public direction: 'asc' | 'desc',
    ) {
        super('request-sort', { bubbles: true, cancelable: true });
    }
}

export class RequestExpandEvent extends Event {
    constructor(public row: PfV6Tr) {
        super('request-expand', { bubbles: true, cancelable: true });
    }
}

// --- pf-v6-table ---

@customElement('pf-v6-table')
export class PfV6Table extends LitElement {
    @property({ type: Boolean, reflect: true })
    accessor compact = false;

    @property({ type: Boolean, reflect: true, attribute: 'no-header' })
    accessor noHeader = false;

    @property({ attribute: 'grid-breakpoint' })
    accessor gridBreakpoint: string = '';

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.setAttribute('role', 'table');
        this.classList.add('pf-v6-c-table');
        if (this.compact) this.classList.add('pf-m-compact');

        this.addEventListener('request-sort', this.#onRequestSort as EventListener);
        this.addEventListener('request-expand', this.#onRequestExpand as EventListener);
    }

    override attributeChangedCallback(name: string, old: string | null, value: string | null) {
        super.attributeChangedCallback(name, old, value);
        if (name === 'compact') {
            this.classList.toggle('pf-m-compact', this.compact);
        }
        if (name === 'grid-breakpoint' && value) {
            this.classList.add(`pf-m-${value}`);
        }
    }

    #onRequestSort = (event: RequestSortEvent) => {
        if (event.defaultPrevented) return;
        event.stopPropagation();

        // Clear sort state from all other headers
        for (const th of this.querySelectorAll<PfV6Th>('pf-v6-th[sortable]')) {
            if (th !== event.column) {
                th.sortDirection = undefined;
                th.removeAttribute('aria-sort');
            }
        }

        // Set sort direction on the clicked header
        event.column.sortDirection = event.direction;
        event.column.setAttribute('aria-sort', event.direction === 'asc' ? 'ascending' : 'descending');

        // Re-dispatch as a simpler 'sort' event for consumers
        this.dispatchEvent(new CustomEvent('sort', {
            detail: { column: event.column, direction: event.direction },
        }));
    };

    #onRequestExpand = (event: RequestExpandEvent) => {
        if (event.defaultPrevented) return;
        event.stopPropagation();
        event.row.expanded = !event.row.expanded;
    };

    // Light DOM -- no render needed beyond slotted content
    override render() {
        return html`<slot></slot>`;
    }
}

// --- pf-v6-thead ---

@customElement('pf-v6-thead')
export class PfV6Thead extends LitElement {
    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.setAttribute('role', 'rowgroup');
    }

    override render() {
        return html`<slot></slot>`;
    }
}

// --- pf-v6-tbody ---

@customElement('pf-v6-tbody')
export class PfV6Tbody extends LitElement {
    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.setAttribute('role', 'rowgroup');
    }

    override render() {
        return html`<slot></slot>`;
    }
}

// --- pf-v6-tr ---

@customElement('pf-v6-tr')
export class PfV6Tr extends LitElement {
    @property({ type: Boolean, reflect: true })
    accessor expandable = false;

    @property({ type: Boolean, reflect: true })
    accessor expanded = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.setAttribute('role', this.expandable ? 'rowgroup' : 'row');
        this.classList.add('pf-v6-c-table__tr');
    }

    override attributeChangedCallback(name: string, old: string | null, value: string | null) {
        super.attributeChangedCallback(name, old, value);
        if (name === 'expanded') {
            this.classList.toggle('pf-m-expanded', this.expanded);
        }
    }

    override render() {
        return html`
            ${this.expandable ? html`
                <div role="row" class="pf-v6-c-table__tr">
                    <td class="pf-v6-c-table__toggle" role="cell">
                        <button class="pf-v6-c-button pf-m-plain"
                                aria-expanded=${String(this.expanded)}
                                @click=${() => this.dispatchEvent(new RequestExpandEvent(this))}>
                            <span class="pf-v6-c-table__toggle-icon">
                                <svg fill="currentColor" height="1em" width="1em" viewBox="0 0 256 512" aria-hidden="true">
                                    <path d="M224.3 273l-136 136c-9.4 9.4-24.6 9.4-33.9 0l-22.6-22.6c-9.4-9.4-9.4-24.6 0-33.9l96.4-96.4-96.4-96.4c-9.4-9.4-9.4-24.6 0-33.9L54.3 103c9.4-9.4 24.6-9.4 33.9 0l136 136c9.5 9.4 9.5 24.6.1 34z"/>
                                </svg>
                            </span>
                        </button>
                    </td>
                    <slot></slot>
                </div>
                ${this.expanded ? html`
                    <div role="row" class="pf-v6-c-table__expandable-row pf-m-expanded">
                        <slot name="expansion"></slot>
                    </div>
                ` : nothing}
            ` : html`<slot></slot>`}
        `;
    }
}

// --- pf-v6-th ---

const DIRECTIONS = { asc: 'desc', desc: 'asc' } as const;

@customElement('pf-v6-th')
export class PfV6Th extends LitElement {
    @property({ type: Boolean, reflect: true })
    accessor sortable = false;

    @property({ attribute: 'sort-direction', reflect: true })
    accessor sortDirection: 'asc' | 'desc' | undefined;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.setAttribute('role', 'columnheader');
        this.classList.add('pf-v6-c-table__th');
        if (this.sortable) {
            this.classList.add('pf-v6-c-table__sort');
        }
    }

    #onClick() {
        if (!this.sortable) return;
        const next = DIRECTIONS[this.sortDirection ?? 'asc'];
        this.dispatchEvent(new RequestSortEvent(this, next));
    }

    override render() {
        if (this.sortable) {
            const isSorted = !!this.sortDirection;
            return html`
                <button class="pf-v6-c-table__button"
                        @click=${() => this.#onClick()}>
                    <div class="pf-v6-c-table__button-content">
                        <span class="pf-v6-c-table__text"><slot></slot></span>
                        <span class="pf-v6-c-table__sort-indicator">
                            ${this.sortDirection === 'asc'
                                ? html`<svg fill="currentColor" height="1em" width="1em" viewBox="0 0 256 512" aria-hidden="true"><path d="M88 166V468c0 7 5 12 12 12h56c7 0 12-5 12-12V166h46c21 0 32-26 17-41L145 39c-9-9-25-9-34 0L25 125c-15 15-4 41 17 41H88z"/></svg>`
                                : this.sortDirection === 'desc'
                                    ? html`<svg fill="currentColor" height="1em" width="1em" viewBox="0 0 256 512" aria-hidden="true"><path d="M168 346V44c0-7-5-12-12-12h-56c-7 0-12 5-12 12v302H42c-21 0-32 26-17 41l86 86c9 9 25 9 34 0l86-86c15-15 4-41-17-41H168z"/></svg>`
                                    : html`<svg fill="currentColor" height="1em" width="1em" viewBox="0 0 256 512" aria-hidden="true"><path d="M214 378H168V134h46c21 0 32-26 17-41L145 7c-9-9-25-9-34 0L25 93c-15 15-4 41 17 41H88v244H42c-21 0-32 26-17 41l86 86c9 9 25 9 34 0l86-86c15-15 4-41-17-41z"/></svg>`
                            }
                        </span>
                    </div>
                </button>`;
        }
        return html`<slot></slot>`;
    }
}

// --- pf-v6-td ---

@customElement('pf-v6-td')
export class PfV6Td extends LitElement {
    @property({ type: Boolean, reflect: true, attribute: 'action' })
    accessor isAction = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.setAttribute('role', 'cell');
        this.classList.add('pf-v6-c-table__td');
        if (this.isAction) this.classList.add('pf-v6-c-table__action');
    }

    override render() {
        return html`<slot></slot>`;
    }
}

// --- pf-v6-caption ---

@customElement('pf-v6-caption')
export class PfV6Caption extends LitElement {
    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.classList.add('pf-v6-c-table__caption');
    }

    override render() {
        return html`<slot></slot>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'pf-v6-table': PfV6Table;
        'pf-v6-thead': PfV6Thead;
        'pf-v6-tbody': PfV6Tbody;
        'pf-v6-tr': PfV6Tr;
        'pf-v6-th': PfV6Th;
        'pf-v6-td': PfV6Td;
        'pf-v6-caption': PfV6Caption;
    }
}
