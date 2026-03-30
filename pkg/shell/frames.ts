/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* This component renders all the iframes for the pages.
 *
 * We manage iframe DOM elements imperatively because:
 * - Setting "src" carelessly creates spurious browser history entries
 * - We need to adjust the window and document inside the iframe
 */

import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { ShellState, ShellFrame } from "./state";
import { IdleTimeoutState } from "./idle";

@customElement('cockpit-frames')
export class CockpitFrames extends LitElement {
    @property({ attribute: false }) accessor state!: ShellState;
    @property({ attribute: false }) accessor idleState!: IdleTimeoutState;

    override createRenderRoot() {
        return this;
    }

    override updated() {
        const content = this.querySelector('#content') as HTMLDivElement;
        if (!content) return;

        const { frames, current_frame } = this.state;
        const hidden = this.hidden;

        function iframe_remove(elt: HTMLIFrameElement) {
            elt.remove();
        }

        function iframe_new(name: string) {
            const elt = document.createElement("iframe");
            elt.setAttribute("name", name);
            elt.style.display = "none";
            content.appendChild(elt);
            return elt;
        }

        const setup_iframe = (frame: ShellFrame, iframe: HTMLIFrameElement) => {
            if (!iframe.contentWindow)
                return;

            this.idleState.setupIdleResetEventListeners(iframe.contentWindow);
            iframe.contentWindow.addEventListener("unload", () => teardown_iframe(frame), { once: true });

            if (iframe.contentDocument && iframe.contentDocument.documentElement) {
                iframe.contentDocument.documentElement.lang = this.state.config.language;
                if (this.state.config.language_direction)
                    iframe.contentDocument.documentElement.dir = this.state.config.language_direction;
            }

            if (!frame.ready) {
                frame.ready = true;
                this.state.update();
            }
        };

        const teardown_iframe = (frame: ShellFrame) => {
            if (frame.ready) {
                frame.ready = false;
                this.state.update();
            }
        };

        const iframes_by_name: Record<string, HTMLIFrameElement> = {};

        for (let i = 0; i < content.children.length; i++) {
            const c = content.children[i];
            const name = c.getAttribute('name');
            if (c.nodeName == "IFRAME" && name) {
                iframes_by_name[name] = c as HTMLIFrameElement;
            }
        }

        // Remove obsolete iframes
        for (const name in iframes_by_name) {
            if (!frames[name] || frames[name].url == null)
                iframe_remove(iframes_by_name[name]);
        }

        // Add new and update existing iframes
        for (const name in frames) {
            const frame = frames[name];
            if (!frame.url)
                continue;

            let iframe = iframes_by_name[name];

            if (!iframe) {
                iframe = iframe_new(name);
                iframe.setAttribute("class", "container-frame");
                iframe.setAttribute("data-host", frame.host);
                iframe.addEventListener("load", () => setup_iframe(frame, iframe));
            }

            if (iframe.getAttribute("title") != frame.title)
                iframe.setAttribute("title", frame.title);

            if (frame.loaded && iframe.getAttribute("data-loaded") == null)
                iframe.setAttribute("data-loaded", "1");
            else if (!frame.loaded && iframe.getAttribute("data-loaded"))
                iframe.removeAttribute("data-loaded");

            const src = frame.url + "#" + frame.hash;

            if (iframe.getAttribute('src') != src) {
                if (iframe.contentWindow) {
                    iframe.contentWindow.location.replace(src);
                }
                iframe.setAttribute('src', src);
            }

            iframe.style.display = (!hidden && frame == current_frame && frame.ready) ? "block" : "none";
        }
    }

    override render() {
        return html`<div id="content" class="area-ct-content" role="main" tabindex="-1"></div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-frames': CockpitFrames;
    }
}
