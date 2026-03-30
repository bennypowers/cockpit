/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import "page.scss";

import "cockpit-components-logs-panel.ts";

document.addEventListener("DOMContentLoaded", function() {
    const cur_unit_id = "certmonger.service";
    const match = [
        "_SYSTEMD_UNIT=" + cur_unit_id, "+",
        "COREDUMP_UNIT=" + cur_unit_id, "+",
        "UNIT=" + cur_unit_id
    ];

    const journalBox = document.getElementById('journal-box')!;
    journalBox.innerHTML = '';
    const logsPanel = document.createElement('cockpit-logs-panel') as import("cockpit-components-logs-panel.ts").LogsPanel;
    logsPanel.title = "Logs!";
    logsPanel.match = match;
    logsPanel.max = 10;
    journalBox.appendChild(logsPanel);
});
