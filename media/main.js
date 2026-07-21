(function () {
    const vscode = acquireVsCodeApi();

    const setupSection = document.getElementById('setup');
    const chatSection = document.getElementById('chat');
    const apiKey1Input = document.getElementById('apiKey1');
    const apiKey2Input = document.getElementById('apiKey2');
    const connectBtn = document.getElementById('connectBtn');
    const setupStatus = document.getElementById('setupStatus');

    const settingsBtn = document.getElementById('settingsBtn');
    const settingsDiv = document.getElementById('settings');
    const model1Select = document.getElementById('model1');
    const model2Select = document.getElementById('model2');
    const refreshBtn = document.getElementById('refreshBtn');
    const changeKeyBtn = document.getElementById('changeKeyBtn');
    const clearChatBtn = document.getElementById('clearChatBtn');
    const settingsStatus = document.getElementById('settingsStatus');
    const sessionSelect = document.getElementById('sessionSelect');
    const restoreSessionBtn = document.getElementById('restoreSessionBtn');
    const deleteSessionBtn = document.getElementById('deleteSessionBtn');

    const messagesDiv = document.getElementById('messages');
    const promptInput = document.getElementById('prompt');
    const sendBtn = document.getElementById('sendBtn');
    const stopBtn = document.getElementById('stopBtn');
    const chatStatus = document.getElementById('chatStatus');

    const selectionBtn = document.getElementById('selectionBtn');
    const selectionBadge = document.getElementById('selectionBadge');
    const removeSelectionBtn = document.getElementById('removeSelectionBtn');

    const approvalCard = document.getElementById('approvalCard');
    const approvalTitle = document.getElementById('approvalTitle');
    const approvalDesc = document.getElementById('approvalDesc');
    const approvalDetail = document.getElementById('approvalDetail');
    const approveBtn = document.getElementById('approveBtn');
    const declineBtn = document.getElementById('declineBtn');

    const changedFilesPanel = document.getElementById('changedFilesPanel');
    const fileCountSpan = document.getElementById('fileCount');
    const filesList = document.getElementById('filesList');
    const revertAllBtn = document.getElementById('revertAllBtn');

    let attachedCode = '';
    let isTaskRunning = false;
    let currentAssistantMsgDiv = null;

    vscode.postMessage({ command: 'ready' });

    connectBtn.addEventListener('click', () => {
        const k1 = apiKey1Input.value.trim();
        const k2 = apiKey2Input.value.trim();
        if (!k1) {
            setupStatus.textContent = 'Please enter an API key for Agent 1.';
            return;
        }
        setupStatus.textContent = 'Connecting...';
        vscode.postMessage({
            command: 'saveSettings',
            apiKey1: k1,
            apiKey2: k2,
            model1: model1Select.value,
            model2: model2Select.value,
        });
    });

    settingsBtn.addEventListener('click', () => {
        settingsDiv.hidden = !settingsDiv.hidden;
    });

    refreshBtn.addEventListener('click', () => {
        settingsStatus.textContent = 'Refreshing models...';
        vscode.postMessage({ command: 'fetchModels', agent: 1 });
        vscode.postMessage({ command: 'fetchModels', agent: 2 });
    });

    changeKeyBtn.addEventListener('click', () => {
        chatSection.hidden = true;
        setupSection.hidden = false;
        setupStatus.textContent = '';
    });

    clearChatBtn.addEventListener('click', () => {
        messagesDiv.innerHTML = '<div id="welcome" class="welcome">What coding task would you like me to accomplish?</div>';
        changedFilesPanel.hidden = true;
        filesList.innerHTML = '';
        vscode.postMessage({ command: 'newChat' });
    });
    restoreSessionBtn.addEventListener('click', () => {
        if (sessionSelect.value) vscode.postMessage({ command: 'restoreSession', id: sessionSelect.value });
    });
    deleteSessionBtn.addEventListener('click', () => {
        if (sessionSelect.value) vscode.postMessage({ command: 'deleteSession', id: sessionSelect.value });
    });

    sendBtn.addEventListener('click', submitTask);
    promptInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submitTask();
        }
    });

    stopBtn.addEventListener('click', () => {
        vscode.postMessage({ command: 'cancelTask' });
    });

    approveBtn.addEventListener('click', () => {
        approvalCard.hidden = true;
        vscode.postMessage({ command: 'approvalResponse', approved: true });
    });

    declineBtn.addEventListener('click', () => {
        approvalCard.hidden = true;
        vscode.postMessage({ command: 'approvalResponse', approved: false });
    });

    revertAllBtn.addEventListener('click', () => {
        vscode.postMessage({ command: 'revertAll' });
    });

    selectionBtn.addEventListener('click', () => {
        vscode.postMessage({ command: 'getSelectedCode' });
    });

    removeSelectionBtn.addEventListener('click', () => {
        attachedCode = '';
        selectionBadge.hidden = true;
    });

    function submitTask() {
        const prompt = promptInput.value.trim();
        if (!prompt || isTaskRunning) return;

        promptInput.value = '';
        const welcome = document.getElementById('welcome');
        if (welcome) welcome.remove();

        appendMessage('user', prompt);
        const codeForTask = attachedCode;
        attachedCode = '';
        selectionBadge.hidden = true;

        setTaskRunning(true);
        vscode.postMessage({
            command: 'startTask',
            prompt,
            selectedCode: codeForTask || undefined,
        });
    }

    function setTaskRunning(running) {
        isTaskRunning = running;
        sendBtn.disabled = running;
        stopBtn.hidden = !running;
        chatStatus.textContent = running ? 'Agent is working on your task...' : '';
    }

    function appendMessage(role, text) {
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${role}`;
        msgDiv.textContent = text;
        messagesDiv.appendChild(msgDiv);
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
        return msgDiv;
    }

    function appendProgressEvent(event) {
        let container = document.getElementById('timeline_container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'timeline_container';
            container.className = 'timeline-container';
            messagesDiv.appendChild(container);
        }

        let item = document.getElementById(`evt_${event.id}`);
        if (!item) {
            item = document.createElement('div');
            item.id = `evt_${event.id}`;
            item.className = 'timeline-item';
            container.appendChild(item);
        }

        item.className = `timeline-item status-${event.status} phase-${event.phase}`;
        item.innerHTML = `
            <span class="icon">${getStatusIcon(event.status)}</span>
            <div class="info">
                <div class="label">${escapeHtml(event.label)}</div>
                ${event.detail ? `<div class="detail">${escapeHtml(event.detail)}</div>` : ''}
            </div>
        `;

        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    }

    function getStatusIcon(status) {
        switch (status) {
            case 'running': return '⏳';
            case 'success': return '✓';
            case 'error': return '✗';
            default: return '•';
        }
    }

    window.addEventListener('message', (event) => {
        const msg = event.data;
        switch (msg.command) {
            case 'state':
                if (msg.configured) {
                    setupSection.hidden = true;
                    chatSection.hidden = false;
                } else {
                    setupSection.hidden = false;
                    chatSection.hidden = true;
                }
                break;

            case 'settingsSaved':
                setupSection.hidden = true;
                chatSection.hidden = false;
                settingsStatus.textContent = 'Settings saved.';
                break;

            case 'settingsError':
                setupStatus.textContent = msg.error;
                settingsStatus.textContent = msg.error;
                break;

            case 'modelsLoaded':
                const targetSelect = msg.agent === 2 ? model2Select : model1Select;
                targetSelect.innerHTML = '';
                msg.models.forEach((m) => {
                    const opt = document.createElement('option');
                    opt.value = m.id;
                    opt.textContent = m.name;
                    if (m.id === msg.selected) opt.selected = true;
                    targetSelect.appendChild(opt);
                });
                break;

            case 'taskStarted':
                setTaskRunning(true);
                currentAssistantMsgDiv = null;
                break;

            case 'progressEvent':
                appendProgressEvent(msg.event);
                break;

            case 'assistantChunk':
                if (!currentAssistantMsgDiv) {
                    currentAssistantMsgDiv = appendMessage('assistant', '');
                }
                currentAssistantMsgDiv.textContent += msg.chunk;
                messagesDiv.scrollTop = messagesDiv.scrollHeight;
                break;

            case 'approvalRequired':
                approvalTitle.textContent = msg.request.title;
                approvalDesc.textContent = msg.request.description;
                approvalDetail.textContent = msg.request.detail;
                approvalCard.hidden = false;
                break;

            case 'fileChangesUpdated':
                renderFileChanges(msg.changes);
                break;

            case 'taskCompleted':
                setTaskRunning(false);
                if (msg.summary) {
                    appendMessage('assistant', msg.summary);
                }
                break;

            case 'taskFailed':
                setTaskRunning(false);
                appendMessage('error', msg.error || 'Task failed.');
                break;

            case 'taskCancelled':
                setTaskRunning(false);
                appendMessage('error', 'Task cancelled by user.');
                break;

            case 'selectedCode':
                if (msg.code) {
                    attachedCode = msg.code;
                    selectionBadge.hidden = false;
                }
                break;

            case 'sessionCleared':
                setTaskRunning(false);
                break;
            case 'sessionsLoaded':
                sessionSelect.innerHTML = '';
                if (!msg.sessions.length) {
                    const empty = document.createElement('option');
                    empty.value = '';
                    empty.textContent = 'No saved sessions';
                    sessionSelect.appendChild(empty);
                } else {
                    msg.sessions.forEach((session) => {
                        const option = document.createElement('option');
                        option.value = session.id;
                        option.textContent = session.title;
                        sessionSelect.appendChild(option);
                    });
                }
                break;
            case 'sessionRestored':
                messagesDiv.innerHTML = '';
                msg.session.messages.forEach((message) => appendMessage(message.role === 'assistant' ? 'assistant' : 'user', message.text));
                settingsDiv.hidden = true;
                break;
        }
    });

    function renderFileChanges(changes) {
        if (!changes || changes.length === 0) {
            changedFilesPanel.hidden = true;
            filesList.innerHTML = '';
            return;
        }

        changedFilesPanel.hidden = false;
        fileCountSpan.textContent = changes.length;
        filesList.innerHTML = '';

        changes.forEach((fc) => {
            const li = document.createElement('li');
            li.className = `file-item badge-${fc.type}`;
            li.innerHTML = `
                <span class="file-type">${fc.type.toUpperCase()}</span>
                <span class="file-path" title="${escapeHtml(fc.relativePath)}">${escapeHtml(fc.relativePath)}</span>
                <div class="file-actions">
                    <button class="btn-open" title="Open file">Open</button>
                    <button class="btn-diff" title="View diff">Diff</button>
                    <button class="btn-revert" title="Revert file">Revert</button>
                </div>
            `;

            li.querySelector('.btn-open').addEventListener('click', () => {
                vscode.postMessage({ command: 'openFile', relativePath: fc.relativePath });
            });
            li.querySelector('.btn-diff').addEventListener('click', () => {
                vscode.postMessage({ command: 'openDiff', relativePath: fc.relativePath });
            });

            li.querySelector('.btn-revert').addEventListener('click', () => {
                vscode.postMessage({ command: 'revertFile', relativePath: fc.relativePath });
            });

            filesList.appendChild(li);
        });
    }

    function escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
})();
