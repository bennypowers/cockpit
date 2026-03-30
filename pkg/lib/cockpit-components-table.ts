/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { ifDefined } from 'lit/directives/if-defined.js';

import '../../_vendor/elements/pf-v6-table/pf-v6-table.js';

import './cockpit-components-table.scss';

const _ = cockpit.gettext;

/* This is a wrapper around pf-v6-table elements.
 *
 * Properties:
 * - caption: string
 * - tableId: optional identifier
 * - className: additional classes added to the Table
 * - actions: additional listing-wide actions (TemplateResult[])
 * - columns: { title: string, header?: boolean, sortable?: boolean }[] or string[]
 * - rows: ListingTableRowProps[]
 * - emptyCaption: string/TemplateResult to show if list is empty
 * - emptyCaptionDetail: extra details to show after emptyCaption
 * - emptyComponent: Whole empty state component to show if the list is empty
 * - isEmptyStateInTable: if empty state is result of a filter
 * - loading: string to show when content is loading
 * - variant: 'compact' for compact tables
 * - showHeader: boolean, defaults to true
 * - sortIndex: initial sort column index
 * - sortDirection: 'asc' | 'desc'
 * - onRowClick: callback(event, row)
 * - onSelect: callback(event, isSelected, rowIndex, rowKey)
 * - onHeaderSelect: callback(event, isSelected)
 * - afterToggle: callback(expanded: boolean)
 * - onExpand: callback(expanded: Record<string|number, boolean>)
 */

export interface ListingTableRowColumnProps {
    title: TemplateResult | string;
    sortKey?: string;
    props?: Record<string, unknown>;
}

export type ListingTableRowColumn = TemplateResult | string | ListingTableRowColumnProps;

function cell_is_props(cell: ListingTableRowColumn): cell is ListingTableRowColumnProps {
    return typeof cell === 'object' && cell !== null && 'title' in cell && !('_$litType$' in cell);
}

export interface ListingTableRowProps {
    columns: ListingTableRowColumn[];
    props?: Record<string, unknown>;
    expandedContent?: TemplateResult;
    selected?: boolean;
    initiallyExpanded?: boolean;
    hasPadding?: boolean;
}

export interface ListingTableColumnProps {
    title: string;
    header?: boolean;
    sortable?: boolean;
    props?: Record<string, unknown>;
}

export type RowRecord = Record<string | number, boolean>;

type SelectCallback = (event: Event, isSelected: boolean, rowIndex: number, rowKey: string | number) => void;
type HeaderSelectCallback = (event: Event, isSelected: boolean) => void;
type RowClickCallback = (event: Event, row: ListingTableRowProps) => void;
type SortMethodCallback = (rows: ListingTableRowProps[], dir: 'asc' | 'desc', index: number) => ListingTableRowProps[];

@customElement('cockpit-listing-table')
export class CockpitListingTable extends LitElement {
    @property() accessor caption = '';
    @property() accessor tableId = '';
    @property() accessor className = '';
    @property({ attribute: false }) accessor actions: TemplateResult[] = [];
    @property({ attribute: false }) accessor columns: (string | ListingTableColumnProps)[] = [];
    @property({ attribute: false }) accessor rows: ListingTableRowProps[] = [];
    @property({ attribute: false }) accessor emptyCaption: TemplateResult | string = '';
    @property({ attribute: false }) accessor emptyCaptionDetail: TemplateResult | string | undefined;
    @property({ attribute: false }) accessor emptyComponent: TemplateResult | undefined;
    @property({ type: Boolean }) accessor isEmptyStateInTable = false;
    @property() accessor loading = '';
    @property() accessor variant = '';
    @property({ type: Boolean }) accessor showHeader = true;
    @property({ type: Number }) accessor sortIndex = 0;
    @property() accessor sortDirection: 'asc' | 'desc' = 'asc';
    @property({ attribute: false }) accessor onRowClick: RowClickCallback | undefined;
    @property({ attribute: false }) accessor onSelect: SelectCallback | undefined;
    @property({ attribute: false }) accessor onHeaderSelect: HeaderSelectCallback | undefined;
    @property({ attribute: false }) accessor afterToggle: ((expanded: boolean) => void) | undefined;
    @property({ attribute: false }) accessor onExpand: ((rows: RowRecord) => void) | undefined;
    @property({ attribute: false }) accessor sortMethod: SortMethodCallback | undefined;
    @property({ type: Boolean }) accessor gridBreakPoint = false;

    @state() accessor #expanded: RowRecord = {};
    @state() accessor #newItems: (string | number)[] = [];
    @state() accessor #currentRowsKeys: (string | number)[] = [];
    @state() accessor #activeSortIndex = 0;
    @state() accessor #activeSortDirection: 'asc' | 'desc' = 'asc';
    #initialized = false;

    override createRenderRoot() {
        return this;
    }

    override willUpdate(changed: Map<string, unknown>) {
        if (!this.#initialized) {
            this.#activeSortIndex = this.sortIndex;
            this.#activeSortDirection = this.sortDirection;
            this.#initialized = true;
        }

        if (changed.has('rows')) {
            this.#detectNewItems();
        }
    }

    #detectNewItems() {
        const rowKeys = this.rows
            .map(row => (row.props as Record<string, unknown>)?.key as string | number | undefined)
            .filter((key): key is string | number => key !== undefined);

        if (this.#currentRowsKeys.length !== 0) {
            const newKeys = rowKeys.filter(key => this.#currentRowsKeys.indexOf(key) === -1);
            if (newKeys.length) {
                setTimeout(() => {
                    this.#newItems = this.#newItems.filter(item => newKeys.indexOf(item) < 0);
                }, 4000);
                this.#newItems = [...this.#newItems, ...newKeys];
            }
        }

        this.#currentRowsKeys = [...new Set([...this.#currentRowsKeys, ...rowKeys])];
    }

    #sortRows(rows: ListingTableRowProps[]): ListingTableRowProps[] {
        function sortkey(col: ListingTableRowColumn): string {
            if (typeof col === 'string') return col;
            if (cell_is_props(col)) {
                if (col.sortKey) return col.sortKey;
                if (typeof col.title === 'string') return col.title;
            }
            return '';
        }

        const sorted = [...rows].sort((a, b) => {
            const aitem = a.columns[this.#activeSortIndex];
            const bitem = b.columns[this.#activeSortIndex];
            return sortkey(aitem).localeCompare(sortkey(bitem));
        });
        return this.#activeSortDirection === 'asc' ? sorted : sorted.reverse();
    }

    #onSort(index: number) {
        if (this.#activeSortIndex === index) {
            this.#activeSortDirection = this.#activeSortDirection === 'asc' ? 'desc' : 'asc';
        } else {
            this.#activeSortIndex = index;
            this.#activeSortDirection = 'asc';
        }
    }

    #toggleExpand(rowKey: string | number) {
        const newExpanded = { ...this.#expanded, [rowKey]: !this.#expanded[rowKey] };
        this.#expanded = newExpanded;
        if (this.afterToggle)
            this.afterToggle(!this.#expanded[rowKey]);
        if (this.onExpand)
            this.onExpand(newExpanded);
    }

    override render() {
        let rows = [...this.rows];
        const cells = this.columns;
        const isSortable = cells.some(col => typeof col !== 'string' && col.sortable);
        const isExpandable = rows.some(row => row.expandedContent);

        const tableClasses: Record<string, boolean> = {
            'ct-table': true,
            'ct-table-empty': rows.length === 0,
        };
        if (this.className) {
            for (const cls of this.className.split(' ')) {
                if (cls) tableClasses[cls] = true;
            }
        }

        const headerEl = (this.caption || this.actions.length > 0)
            ? html`<header class="ct-table-header">
                       <h3 class="ct-table-heading">${this.caption}</h3>
                       ${this.actions.length > 0
                           ? html`<div class="ct-table-actions">${this.actions}</div>`
                           : nothing}
                   </header>`
            : nothing;

        if (this.loading) {
            return html`
                <div class="pf-v6-c-empty-state">
                    <div class="pf-v6-c-empty-state__content">
                        <div class="pf-v6-c-empty-state__body">${this.loading}</div>
                    </div>
                </div>`;
        }

        if (rows.length === 0) {
            let emptyState;
            if (this.emptyComponent) {
                emptyState = this.emptyComponent;
            } else {
                emptyState = html`
                    <div class="pf-v6-c-empty-state">
                        <div class="pf-v6-c-empty-state__content">
                            <div class="pf-v6-c-empty-state__body">
                                <div>${this.emptyCaption}</div>
                                ${this.emptyCaptionDetail
                                    ? html`<small>${this.emptyCaptionDetail}</small>`
                                    : nothing}
                            </div>
                            ${this.actions.length > 0
                                ? html`<div class="pf-v6-c-empty-state__actions">${this.actions}</div>`
                                : nothing}
                        </div>
                    </div>`;
            }

            if (!this.isEmptyStateInTable)
                return emptyState;

            rows = [{
                columns: [{
                    title: emptyState,
                    props: { colSpan: cells.length }
                } as ListingTableRowColumnProps]
            }];
        }

        const sortedRows = isSortable
            ? (this.sortMethod
                ? this.sortMethod(rows, this.#activeSortDirection, this.#activeSortIndex)
                : this.#sortRows(rows))
            : rows;

        return html`
            ${headerEl}
            <pf-v6-table class=${classMap(tableClasses)}
                         id=${ifDefined(this.tableId || undefined)}
                         ?compact=${this.variant === 'compact'}
                         ?no-header=${!this.showHeader}
                         aria-label=${this.caption || nothing}>
                ${this.showHeader ? this.#renderHead(cells, isExpandable) : nothing}
                ${sortedRows.map((row, rowIndex) => this.#renderRowBody(row, rowIndex, cells, isExpandable))}
            </pf-v6-table>`;
    }

    #renderHead(cells: (string | ListingTableColumnProps)[], isExpandable: boolean) {
        return html`
            <pf-v6-thead>
                <pf-v6-tr>
                    ${isExpandable ? html`<pf-v6-th aria-label=${_("Row expansion")}></pf-v6-th>` : nothing}
                    ${this.onSelect && !this.onHeaderSelect
                        ? html`<pf-v6-th aria-label=${_("Row select")}></pf-v6-th>`
                        : nothing}
                    ${this.onSelect && this.onHeaderSelect
                        ? html`<pf-v6-th aria-label=${_("Row select")}>
                                   <input type="checkbox"
                                       .checked=${this.rows.every(r => r.selected)}
                                       @change=${(e: Event) => {
                                           const input = e.target as HTMLInputElement;
                                           this.onHeaderSelect!(e, input.checked);
                                       }}>
                               </pf-v6-th>`
                        : nothing}
                    ${cells.map((column, columnIndex) => {
                        const isObj = typeof column !== 'string';
                        const title = isObj ? column.title : column;
                        const sortable = isObj && column.sortable;

                        if (sortable) {
                            const isActive = this.#activeSortIndex === columnIndex;
                            return html`
                                <pf-v6-th sortable
                                    sort-direction=${ifDefined(isActive ? this.#activeSortDirection : undefined)}
                                    aria-sort=${isActive ? this.#activeSortDirection === 'asc' ? 'ascending' : 'descending' : 'none'}
                                    @click=${() => this.#onSort(columnIndex)}>
                                    ${title}
                                </pf-v6-th>`;
                        }
                        return html`<pf-v6-th>${title}</pf-v6-th>`;
                    })}
                </pf-v6-tr>
            </pf-v6-thead>`;
    }

    #renderRowBody(row: ListingTableRowProps, rowIndex: number, cells: (string | ListingTableColumnProps)[], isExpandable: boolean) {
        const rowProps = row.props as Record<string, unknown> || {};
        const rowKey = (rowProps.key as string | number) ?? rowIndex;
        const isExpanded = this.#expanded[rowKey] === undefined ? !!row.initiallyExpanded : this.#expanded[rowKey];
        const isNew = this.#newItems.indexOf(rowKey) >= 0;

        const trClasses: Record<string, boolean> = {
            'pf-m-clickable': !!this.onRowClick,
            'ct-new-item': isNew,
        };
        const rowClassName = rowProps.className as string | undefined;
        if (rowClassName) {
            for (const cls of rowClassName.split(' ')) {
                if (cls) trClasses[cls] = true;
            }
        }

        let columnSpanCnt = 0;

        return html`
            <pf-v6-tbody class=${isExpanded && row.expandedContent ? 'pf-m-expanded' : ''}>
                <pf-v6-tr class=${classMap(trClasses)}
                    @click=${this.onRowClick ? (e: Event) => this.onRowClick!(e, row) : nothing}>
                    ${isExpandable
                        ? row.expandedContent
                            ? html`<pf-v6-td class="pf-v6-c-table__toggle">
                                       <button class="pf-v6-c-button pf-m-plain ${isExpanded ? 'pf-m-expanded' : ''}"
                                               type="button"
                                               aria-expanded=${isExpanded ? 'true' : 'false'}
                                               @click=${(e: Event) => { e.stopPropagation(); this.#toggleExpand(rowKey) }}>
                                           <span class="pf-v6-c-table__toggle-icon">&#x25B6;</span>
                                       </button>
                                   </pf-v6-td>`
                            : html`<pf-v6-td class="pf-v6-c-table__toggle"></pf-v6-td>`
                        : nothing}
                    ${this.onSelect
                        ? html`<pf-v6-td class="pf-v6-c-table__check">
                                   <input type="checkbox"
                                       .checked=${!!row.selected}
                                       @change=${(e: Event) => {
                                           const input = e.target as HTMLInputElement;
                                           this.onSelect!(e, input.checked, rowIndex, rowKey);
                                       }}
                                       @click=${(e: Event) => e.stopPropagation()}>
                               </pf-v6-td>`
                        : nothing}
                    ${row.columns.map(cell => {
                        let cellProps: Record<string, unknown>;
                        let children: TemplateResult | string;
                        if (cell_is_props(cell)) {
                            cellProps = cell.props || {};
                            children = cell.title;
                        } else {
                            cellProps = {};
                            children = cell as TemplateResult | string;
                        }

                        const headerCell = cells[columnSpanCnt];
                        const dataLabel = typeof headerCell === 'object' ? headerCell.title : headerCell;
                        const colSpan = cellProps.colSpan as number | undefined;
                        columnSpanCnt += colSpan || 1;

                        const isHeader = typeof headerCell !== 'string' && headerCell?.header;
                        const cellClass = cellProps.className as string || '';

                        if (isHeader) {
                            return html`<pf-v6-th class=${cellClass}
                                            data-label=${ifDefined(dataLabel)}
                                            colspan=${ifDefined(colSpan)}>${children}</pf-v6-th>`;
                        }
                        return html`<pf-v6-td class=${cellClass}
                                        data-label=${ifDefined(dataLabel)}
                                        colspan=${ifDefined(colSpan)}>${children}</pf-v6-td>`;
                    })}
                </pf-v6-tr>
                ${row.expandedContent
                    ? html`<pf-v6-tr class="pf-v6-c-table__expandable-row ${isExpanded ? 'pf-m-expanded' : ''}"
                               ?hidden=${!isExpanded}>
                               <pf-v6-td class="${row.hasPadding ? '' : 'pf-m-no-padding'}"
                                   colspan=${row.columns.length + 1 + (this.onSelect ? 1 : 0)}>
                                   <div class="pf-v6-c-table__expandable-row-content">
                                       ${row.expandedContent}
                                   </div>
                               </pf-v6-td>
                           </pf-v6-tr>`
                    : nothing}
            </pf-v6-tbody>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-listing-table': CockpitListingTable;
    }
}
