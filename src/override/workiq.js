/**
 * WorkIQ integration for LucidMD via Native Messaging.
 * Sends prompts to the local WorkIQ CLI through a native messaging host
 * and renders the markdown response. Includes inline setup guidance when
 * the native host is not installed.
 */
;(function () {
  const WORKIQ_KEY = 'workiq_data'
  const NATIVE_HOST = 'com.workiq.bridge'
  const DEFAULT_PROMPT = 'get work items and messages that need addressed today'
  const PROMPT_SUFFIX = '\n\ngive response as concise bullets with headings - focus what is urgent. provide response as markdown'
  const INSTALL_DIR = '%LocalAppData%\\LucidWorkIQBridge'
  const STALE_MS = 10 * 60 * 60 * 1000 // 10 hours

  const notepad = document.querySelector('.notepad')
  const panel = document.querySelector('.workiq-panel')
  const promptEl = document.querySelector('.workiq-prompt')
  const submitBtn = document.querySelector('.workiq-submit')
  const responseEl = document.querySelector('.workiq-response')
  const toggleBtns = document.querySelectorAll('.toggle-btn')
  const comboToggle = document.querySelector('.workiq-combo-toggle')
  let storedResponse = ''
  let lastFetchedAt = 0 // epoch ms of last successful fetch
  let bridgeInstalled = null // null = unknown, true/false after first attempt

  // --- Freshness check: stale if different calendar day or older than STALE_MS ---
  function isResponseStale() {
    if (!lastFetchedAt) return true
    const now = Date.now()
    if (now - lastFetchedAt >= STALE_MS) return true
    // Also stale if the fetch was on a different calendar day
    const fetchDate = new Date(lastFetchedAt).toDateString()
    const today = new Date(now).toDateString()
    return fetchDate !== today
  }

  // --- Combo button: toggle prompt visibility ---
  comboToggle.addEventListener('click', () => {
    const isHidden = promptEl.classList.toggle('hidden')
    comboToggle.classList.toggle('open', !isHidden)
    if (!isHidden) promptEl.focus()
  })

  // --- View Toggle ---
  toggleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view
      toggleBtns.forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      setActiveView(view)
      saveWorkIQData()
    })
  })

  function setActiveView(view) {
    if (view === 'workiq') {
      notepad.style.display = 'none'
      panel.style.display = 'block'
      // Check bridge connectivity on first view
      if (bridgeInstalled === null) {
        checkBridgeConnectivity()
      }
    } else {
      notepad.style.display = 'block'
      panel.style.display = 'none'
    }
  }

  // Proactive connectivity check when WorkIQ tab is first opened
  function checkBridgeConnectivity() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendNativeMessage) {
      bridgeInstalled = false
      showSetupUI()
      return
    }
    // Send a fast ping (bridge responds immediately without calling WorkIQ)
    chrome.runtime.sendNativeMessage(NATIVE_HOST, { ping: true }, (response) => {
      if (chrome.runtime.lastError) {
        bridgeInstalled = false
        showSetupUI()
      } else {
        bridgeInstalled = true
      }
    })
  }

  // --- Storage helpers (use chrome.storage.local for larger data) ---
  function readLocal(cb) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(WORKIQ_KEY, (result) => {
        let d = null
        if (result[WORKIQ_KEY]) {
          try { d = JSON.parse(result[WORKIQ_KEY]) } catch (e) { /* ignore */ }
        }
        if (d && typeof d === 'object') cb(d)
      })
    } else {
      const stored = localStorage.getItem(WORKIQ_KEY)
      if (stored) {
        try {
          const d = JSON.parse(stored)
          if (d && typeof d === 'object') cb(d)
        } catch (e) { /* ignore */ }
      }
    }
  }

  function writeLocal(data) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      const obj = {}
      obj[WORKIQ_KEY] = JSON.stringify(data)
      chrome.storage.local.set(obj)
    } else {
      localStorage.setItem(WORKIQ_KEY, JSON.stringify(data))
    }
  }  // --- Load stored data and auto-refresh if stale ---
  let dataLoaded = false
  readLocal((data) => {
    dataLoaded = true
    if (data.prompt) promptEl.value = data.prompt
    if (data.lastFetchedAt) lastFetchedAt = data.lastFetchedAt
    if (data.lastResponse) {
      storedResponse = data.lastResponse
      responseEl.innerHTML = renderMarkdown(data.lastResponse)
    }
    if (data.activeView === 'workiq') {
      toggleBtns.forEach((b) => {
        b.classList.toggle('active', b.dataset.view === 'workiq')
      })
      setActiveView('workiq')
    }
    // Auto-refresh if the cached response is stale (new day or >10h old)
    if (isResponseStale()) {
      autoRefresh()
    }
  })
  // Fallback: if no stored data at all, auto-refresh on first load
  // (chrome.storage is async so use a short delay; localStorage path is sync)
  setTimeout(() => {
    if (!dataLoaded && isResponseStale()) {
      autoRefresh()
    }
  }, 100)
  // --- Auto-save prompt ---
  promptEl.addEventListener('input', () => saveWorkIQData())

  // --- Auto-refresh on stale data ---
  async function autoRefresh() {
    const prompt = promptEl.value.trim() || DEFAULT_PROMPT
    submitBtn.disabled = true
    submitBtn.textContent = 'Loading\u2026'
    responseEl.innerHTML = '<p class="workiq-loading">Fetching your day from WorkIQ\u2026</p>'
    try {
      const result = await callWorkIQ(prompt)
      storedResponse = result
      lastFetchedAt = Date.now()
      responseEl.innerHTML = renderMarkdown(result)
      saveWorkIQData()
    } catch (err) {
      // On auto-refresh failure, keep any existing cached content visible
      if (storedResponse) {
        responseEl.innerHTML = renderMarkdown(storedResponse)
      } else {
        handleWorkIQError(err)
      }
    } finally {
      submitBtn.disabled = false
      submitBtn.textContent = 'Run'
    }
  }

  // --- Submit ---
  submitBtn.addEventListener('click', async () => {
    const userPrompt = promptEl.value.trim()
    if (!userPrompt) return

    submitBtn.disabled = true
    submitBtn.textContent = 'Loading\u2026'
    responseEl.innerHTML = '<p class="workiq-loading">Fetching your day from WorkIQ\u2026</p>'
    try {
      const result = await callWorkIQ(userPrompt)
      storedResponse = result
      lastFetchedAt = Date.now()
      responseEl.innerHTML = renderMarkdown(result)
      saveWorkIQData()
    } catch (err) {
      handleWorkIQError(err)
    } finally {
      submitBtn.disabled = false
      submitBtn.textContent = 'Run'
    }
  })
  // --- Native Messaging call to WorkIQ CLI ---
  function callWorkIQ(prompt) {
    const fullPrompt = prompt + PROMPT_SUFFIX
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendNativeMessage) {
        reject(new Error('NOT_EXTENSION'))
        return
      }

      chrome.runtime.sendNativeMessage(
        NATIVE_HOST,
        { question: fullPrompt },
        (response) => {
          if (chrome.runtime.lastError) {
            const msg = chrome.runtime.lastError.message || ''
            if (msg.includes('not found') || msg.includes('Native host has exited')) {
              bridgeInstalled = false
              reject(new Error('NOT_INSTALLED'))
            } else {
              reject(new Error(msg))
            }
            return
          }
          if (!response) {
            reject(new Error('No response from WorkIQ bridge'))
            return
          }
          if (response.error) {
            reject(new Error(response.error))
            return
          }
          bridgeInstalled = true
          resolve(response.answer || '')
        }
      )
    })
  }

  // --- Error classification and UI ---
  function handleWorkIQError(err) {
    const code = err.message
    if (code === 'NOT_EXTENSION') {
      responseEl.innerHTML = '<p class="workiq-error">Native messaging requires a Chrome/Edge extension context.</p>'
    } else if (code === 'NOT_INSTALLED') {
      showSetupUI()
    } else if (code.includes('workiq') && code.includes('not recognized')) {
      responseEl.innerHTML =
        '<p class="workiq-error">WorkIQ CLI not found. Install it first:</p>' +
        '<pre><code>npm install -g @microsoft/workiq\nworkiq accept-eula</code></pre>'
    } else {
      responseEl.innerHTML = '<p class="workiq-error">WorkIQ error: ' + escapeHtml(code) + '</p>'
    }
  }

  // --- Setup UI ---
  function showSetupUI() {
    const extId = (typeof chrome !== 'undefined' && chrome.runtime) ? chrome.runtime.id : 'UNKNOWN'
    responseEl.innerHTML =
      '<div class="workiq-setup">' +
        '<h3>WorkIQ Bridge Setup</h3>' +
        '<div class="workiq-setup-actions">' +
          '<button class="workiq-setup-btn" id="workiq-download-setup">Download Setup Script</button>' +
          '<button class="workiq-setup-btn workiq-setup-btn-secondary" id="workiq-test-conn">Test Connection</button>' +
        '</div>' +
        '<p>The native messaging bridge is not installed. This is a one-time setup:</p>' +
        '<ol>' +
          '<li>Click <strong>Download Setup Script</strong> above</li>' +
          '<li>Open PowerShell and run:<br><code>powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\\Downloads\\install-workiq-bridge.ps1"</code></li>' +
          '<li>Reload this page</li>' +
        '</ol>' +
        '<p class="workiq-setup-prereqs">Prerequisites: <a href="https://nodejs.org" target="_blank">Node.js 18+</a> and <code>npm install -g @microsoft/workiq</code></p>' +
      '</div>'

    document.getElementById('workiq-download-setup').addEventListener('click', () => {
      downloadSetupScript(extId)
    })

    document.getElementById('workiq-test-conn').addEventListener('click', async () => {
      const btn = document.getElementById('workiq-test-conn')
      btn.textContent = 'Testing\u2026'
      btn.disabled = true
      try {
        await new Promise((resolve, reject) => {
          chrome.runtime.sendNativeMessage(NATIVE_HOST, { ping: true }, (response) => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message))
            else if (response && response.pong) resolve()
            else reject(new Error('Unexpected response'))
          })
        })
        responseEl.innerHTML = '<p style="color:#4a4">Connection successful! You can now use WorkIQ.</p>'
        bridgeInstalled = true
      } catch (e) {
        btn.textContent = 'Test Connection'
        btn.disabled = false
        if (e.message !== 'NOT_INSTALLED') {
          responseEl.querySelector('.workiq-setup').insertAdjacentHTML('beforeend',
            '<p class="workiq-error" style="margin-top:0.5rem">' + escapeHtml(e.message) + '</p>')
        }
      }
    })
  }

  function downloadSetupScript(extensionId) {
    const bridgeJs = getBridgeJsContent()
    // Escape single quotes for PowerShell here-string safety
    const bridgeJsSafe = bridgeJs.replace(/'@/g, "' @")

    const script = [
      '# WorkIQ Native Messaging Bridge Installer for LucidMarkdown',
      '# Run this script once to set up the WorkIQ bridge.',
      '',
      '$ErrorActionPreference = "Stop"',
      '',
      '$installDir = Join-Path $env:LOCALAPPDATA "LucidWorkIQBridge"',
      'New-Item -ItemType Directory -Path $installDir -Force | Out-Null',
      '',
      '# --- Write workiq-bridge.js ---',
      "$bridgeContent = @'",
      bridgeJsSafe,
      "'@",
      '[System.IO.File]::WriteAllText((Join-Path $installDir "workiq-bridge.js"), $bridgeContent, [System.Text.Encoding]::UTF8)',
      '',
      '# --- Write run.bat ---',
      '$batContent = "@echo off`r`nnode `"%~dp0workiq-bridge.js`""',
      '[System.IO.File]::WriteAllText((Join-Path $installDir "run.bat"), $batContent, [System.Text.Encoding]::ASCII)',
      '',
      '# --- Write native messaging manifest ---',
      '$runBatPath = (Join-Path $installDir "run.bat") -replace "\\\\", "\\\\"',
      '$manifest = @"',
      '{',
      '  "name": "com.workiq.bridge",',
      '  "description": "WorkIQ CLI bridge for LucidMarkdown",',
      '  "path": "$runBatPath",',
      '  "type": "stdio",',
      '  "allowed_origins": [',
      '    "chrome-extension://' + extensionId + '/"',
      '  ]',
      '}',
      '"@',
      '$manifestPath = Join-Path $installDir "com.workiq.bridge.json"',
      '[System.IO.File]::WriteAllText($manifestPath, $manifest, [System.Text.Encoding]::UTF8)',
      '',
      '# --- Register for Edge ---',
      '$edgePath = "HKCU:\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.workiq.bridge"',
      '$edgeParent = Split-Path $edgePath',
      'if (-not (Test-Path $edgeParent)) { New-Item -Path $edgeParent -Force | Out-Null }',
      'New-Item -Path $edgePath -Force | Out-Null',
      'Set-ItemProperty -Path $edgePath -Name "(Default)" -Value $manifestPath',
      '',
      '# --- Register for Chrome ---',
      '$chromePath = "HKCU:\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.workiq.bridge"',
      '$chromeParent = Split-Path $chromePath',
      'if (-not (Test-Path $chromeParent)) { New-Item -Path $chromeParent -Force | Out-Null }',
      'New-Item -Path $chromePath -Force | Out-Null',
      'Set-ItemProperty -Path $chromePath -Name "(Default)" -Value $manifestPath',
      '',
      'Write-Host ""',
      'Write-Host "WorkIQ bridge installed to: $installDir" -ForegroundColor Green',
      'Write-Host "Registered for Edge and Chrome." -ForegroundColor Green',
      'Write-Host ""',
      'Write-Host "Next: Reload the Lucid extension in your browser." -ForegroundColor Yellow',
      'Write-Host ""',
      'Read-Host "Press Enter to close"',
    ].join('\r\n')

    const blob = new Blob([script], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'install-workiq-bridge.ps1'
    a.click()
    URL.revokeObjectURL(url)
  }

  // The bridge JS is embedded here so the setup script is fully self-contained.
  function getBridgeJsContent() {
    return [
      'const { spawn } = require("child_process");',
      'const path = require("path");',
      '',
      'function readMessage(callback) {',
      '  let lenBuf = Buffer.alloc(0);',
      '  process.stdin.on("readable", () => {',
      '    if (lenBuf.length < 4) {',
      '      const chunk = process.stdin.read(4 - lenBuf.length);',
      '      if (!chunk) return;',
      '      lenBuf = Buffer.concat([lenBuf, chunk]);',
      '    }',
      '    if (lenBuf.length < 4) return;',
      '    const msgLen = lenBuf.readUInt32LE(0);',
      '    const msgBuf = process.stdin.read(msgLen);',
      '    if (!msgBuf) return;',
      '    lenBuf = Buffer.alloc(0);',
      '    try {',
      '      callback(JSON.parse(msgBuf.toString("utf-8")));',
      '    } catch (e) {',
      '      sendMessage({ error: "Invalid JSON input" });',
      '      process.exit(1);',
      '    }',
      '  });',
      '}',
      '',
      'function sendMessage(obj) {',
      '  const buf = Buffer.from(JSON.stringify(obj), "utf-8");',
      '  const header = Buffer.alloc(4);',
      '  header.writeUInt32LE(buf.length, 0);',
      '  process.stdout.write(header);',
      '  process.stdout.write(buf);',
      '}',
      '',
      'function askWorkIQ(question) {',
      '  return new Promise((resolve) => {',
      '    const npmDir = path.join(process.env.APPDATA || "", "npm");',
      '    const workiqCmd = path.join(npmDir, "workiq.cmd");',
      '    const child = spawn(workiqCmd, ["ask", "-q", question], {',
      '      timeout: 120000,',
      '      shell: true,',
      '      stdio: ["ignore", "pipe", "pipe"],',
      '    });',
      '',
      '    let stdout = "";',
      '    let stderr = "";',
      '    child.stdout.on("data", (d) => (stdout += d));',
      '    child.stderr.on("data", (d) => (stderr += d));',
      '',
      '    child.on("error", (err) => {',
      '      resolve({ error: err.message.split("\\n")[0] });',
      '    });',
      '',
      '    child.on("close", (code) => {',
      '      if (code === 0) {',
      '        resolve({ answer: stdout.trim() });',
      '      } else {',
      '        resolve({ error: (stderr.trim() || stdout.trim()).split("\\n")[0] || "workiq exited with code " + code });',
      '      }',
      '    });',
      '  });',
      '}',
      '',
      'readMessage(async (msg) => {',
      '  // Fast ping — respond immediately without calling WorkIQ',
      '  if (msg.ping) {',
      '    sendMessage({ pong: true });',
      '    process.exit(0);',
      '    return;',
      '  }',
      '  if (!msg.question || typeof msg.question !== "string") {',
      '    sendMessage({ error: "Missing or invalid question field" });',
      '    process.exit(0);',
      '    return;',
      '  }',
      '  if (msg.question.length > 2000) {',
      '    sendMessage({ error: "Question too long (max 2000 chars)" });',
      '    process.exit(0);',
      '    return;',
      '  }',
      '  const result = await askWorkIQ(msg.question);',
      '  sendMessage(result);',
      '  process.exit(0);',
      '});',
    ].join('\n')
  }
  // --- Persist ---
  function saveWorkIQData() {
    const activeBtn = document.querySelector('.toggle-btn.active')
    const activeView = activeBtn ? activeBtn.dataset.view : 'notepad'
    writeLocal({
      prompt: promptEl.value,
      lastResponse: storedResponse,
      lastFetchedAt: lastFetchedAt,
      activeView: activeView
    })
  }

  // --- Simple Markdown-to-HTML Renderer ---
  function renderMarkdown(text) {
    if (!text) return ''
    var lines = text.split('\n')
    var html = ''
    var inList = false
    var listType = ''
    var inCodeBlock = false
    var codeContent = ''

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i]

      // Fenced code blocks
      if (line.trim().indexOf('```') === 0) {
        if (inCodeBlock) {
          html += '<pre><code>' + escapeHtml(codeContent.trimEnd()) + '</code></pre>'
          codeContent = ''
          inCodeBlock = false
        } else {
          if (inList) { html += '</' + listType + '>'; inList = false }
          inCodeBlock = true
        }
        continue
      }
      if (inCodeBlock) { codeContent += line + '\n'; continue }

      // Headings
      var hm = line.match(/^(#{1,6})\s+(.+)$/)
      if (hm) {
        if (inList) { html += '</' + listType + '>'; inList = false }
        html += '<h' + hm[1].length + '>' + formatInline(hm[2]) + '</h' + hm[1].length + '>'
        continue
      }

      // Horizontal rule
      if (/^(\s*)([-*_])\s*\2\s*\2[\s\2]*$/.test(line)) {
        if (inList) { html += '</' + listType + '>'; inList = false }
        html += '<hr>'
        continue
      }

      // Unordered list
      var ulm = line.match(/^(\s*)[-*+]\s+(.+)$/)
      if (ulm) {
        if (!inList || listType !== 'ul') {
          if (inList) html += '</' + listType + '>'
          html += '<ul>'
          inList = true
          listType = 'ul'
        }
        html += '<li>' + formatInline(ulm[2]) + '</li>'
        continue
      }

      // Ordered list
      var olm = line.match(/^(\s*)\d+\.\s+(.+)$/)
      if (olm) {
        if (!inList || listType !== 'ol') {
          if (inList) html += '</' + listType + '>'
          html += '<ol>'
          inList = true
          listType = 'ol'
        }
        html += '<li>' + formatInline(olm[2]) + '</li>'
        continue
      }

      // Blockquote
      var bqm = line.match(/^>\s*(.*)$/)
      if (bqm) {
        if (inList) { html += '</' + listType + '>'; inList = false }
        html += '<blockquote>' + formatInline(bqm[1]) + '</blockquote>'
        continue
      }

      // Empty line
      if (line.trim() === '') {
        if (inList) { html += '</' + listType + '>'; inList = false }
        continue
      }

      // Close open list before paragraph
      if (inList) { html += '</' + listType + '>'; inList = false }

      // Paragraph
      html += '<p>' + formatInline(line) + '</p>'
    }

    if (inList) html += '</' + listType + '>'
    if (inCodeBlock) html += '<pre><code>' + escapeHtml(codeContent.trimEnd()) + '</code></pre>'
    return html
  }

  function formatInline(text) {
    var s = escapeHtml(text)
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    s = s.replace(/\*(.+?)\*/g, '<em>$1</em>')
    s = s.replace(/~~(.+?)~~/g, '<del>$1</del>')
    s = s.replace(/`(.+?)`/g, '<code>$1</code>')
    // Links — only allow http(s) and mailto protocols
    s = s.replace(/\[(.+?)\]\((.+?)\)/g, function (_, label, url) {
      if (/^https?:|^mailto:/i.test(url)) {
        return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
      }
      return label
    })
    return s
  }

  function escapeHtml(text) {
    var el = document.createElement('span')
    el.textContent = text
    return el.innerHTML
  }
})()
