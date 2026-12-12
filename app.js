(() => {
  'use strict';

  const { PDFDocument, rgb } = window.PDFLib;
  const pdfjsLib = window.pdfjsLib;
  if (pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  }

  const WEBHOOK_STORAGE_KEY = 'ksb_automail_webhook_v1';

  const GOOGLE_APPS_SCRIPT_CODE = `function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var to = (data.toEmail || 'theksb11@gmail.com').trim();
    if (!to) throw new Error('Recipient email address is required.');
    if (data.test) {
      GmailApp.sendEmail(
        to,
        'Auto-Mail Connected — The KSB Insurance Hub™',
        'Your KSB Policy Header web app is connected!\\n\\nEvery policy PDF you upload will automatically be emailed to this address with your KSB renewal header attached.',
        { name: 'The KSB Insurance Hub' }
      );
      return ContentService.createTextOutput(JSON.stringify({ ok: true, toEmail: to, message: 'Test email sent to ' + to + '!' })).setMimeType(ContentService.MimeType.JSON);
    }
    var filename = (data.filename || 'Policy_KSB.pdf').replace(/[^A-Za-z0-9._ -]+/g, '_');
    if (filename.toLowerCase().slice(-4) !== '.pdf') filename += '.pdf';
    var blob = Utilities.newBlob(Utilities.base64Decode(data.pdfBase64), 'application/pdf', filename);
    GmailApp.sendEmail(
      to,
      'KSB Policy PDF — ' + filename,
      'Attached is your branded policy PDF: ' + filename + '\\n\\nSourced and serviced by The KSB Insurance Hub™\\nFor Renewal Contact: 9811157973 | www.ksbinsurance.in',
      { attachments: [blob], name: 'The KSB Insurance Hub' }
    );
    return ContentService.createTextOutput(JSON.stringify({ ok: true, toEmail: to, filename: filename })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) })).setMimeType(ContentService.MimeType.JSON);
  }
}`;

  const state = {
    outputBytes: null,
    outputName: '',
    pageCount: 1,
    currentPage: 1,
    headerBytes: null,
    footerBytes: null,
    hasLocalServer: false,
    mailConfig: {
      configured: false,
      enabled: false,
      toEmail: 'theksb11@gmail.com',
      webhookUrl: '',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpUser: '',
      hasPassword: false,
    },
  };

  const el = {
    fileInput: document.getElementById('fileInput'),
    uploadBox: document.getElementById('uploadBox'),
    uploadBtn: document.getElementById('uploadBtn'),
    resultBox: document.getElementById('resultBox'),
    fileName: document.getElementById('fileName'),
    filePages: document.getElementById('filePages'),
    uploadAnotherBtn: document.getElementById('uploadAnotherBtn'),
    downloadBtn: document.getElementById('downloadBtn'),
    mailBanner: document.getElementById('mailBanner'),
    previewNav: document.getElementById('previewNav'),
    prevBtn: document.getElementById('prevBtn'),
    nextBtn: document.getElementById('nextBtn'),
    pageLabel: document.getElementById('pageLabel'),
    previewCanvas: document.getElementById('previewCanvas'),
    busyOverlay: document.getElementById('busyOverlay'),
    busyText: document.getElementById('busyText'),
    mailDot: document.getElementById('mailDot'),
    mailLabel: document.getElementById('mailLabel'),
    openMailSettingsBtn: document.getElementById('openMailSettingsBtn'),
    mailModal: document.getElementById('mailModal'),
    closeModalBtn: document.getElementById('closeModalBtn'),
    mailForm: document.getElementById('mailForm'),
    mailEnabled: document.getElementById('mailEnabled'),
    toEmail: document.getElementById('toEmail'),
    webhookFields: document.getElementById('webhookFields'),
    webhookUrl: document.getElementById('webhookUrl'),
    copyScriptBtn: document.getElementById('copyScriptBtn'),
    smtpFields: document.getElementById('smtpFields'),
    smtpUser: document.getElementById('smtpUser'),
    smtpPass: document.getElementById('smtpPass'),
    smtpHost: document.getElementById('smtpHost'),
    smtpPort: document.getElementById('smtpPort'),
    modalMsg: document.getElementById('modalMsg'),
    testMailBtn: document.getElementById('testMailBtn'),
    saveMailBtn: document.getElementById('saveMailBtn'),
  };

  // ── HELPERS ──
  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function uint8ArrayToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function dataUrlToUint8Array(dataUrl) {
    return base64ToUint8Array(dataUrl.split(',')[1]);
  }

  function setBusy(on, text) {
    el.busyOverlay.classList.toggle('hidden', !on);
    if (text) el.busyText.textContent = text;
  }

  function setMailBanner(kind, text) {
    if (!text) {
      el.mailBanner.classList.add('hidden');
      return;
    }
    el.mailBanner.className = `mail-banner ${kind}`;
    el.mailBanner.textContent = text;
  }

  function setModalMsg(kind, text) {
    if (!text) {
      el.modalMsg.classList.add('hidden');
      return;
    }
    el.modalMsg.className = `modal-msg ${kind}`;
    el.modalMsg.textContent = text;
  }

  // ── HELPER: DRAW ONE BRANDED PAGE (PAGE 1 = TOP HEADER, PAGE 2+ = BOTTOM FOOTER) ──
  function drawPageWithBranding(outDoc, pageWidth, pageHeight, drawSourceFn, headerImg, footerImg, pageIndex) {
    const ptPerMm = 72 / 25.4;
    const newPage = outDoc.addPage([pageWidth, pageHeight]);
    newPage.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: rgb(1, 1, 1) });

    if (pageIndex === 0 || !footerImg) {
      // Page 1: Full KSB Print-Safe Header on TOP
      const headerH = pageWidth * (headerImg.height / headerImg.width);
      const gapPt = 1.5 * ptPerMm;
      const bottomPadPt = 2 * ptPerMm;
      const availH = Math.max(40, pageHeight - headerH - gapPt - bottomPadPt);
      const scale = Math.min(1, availH / pageHeight);
      const drawW = pageWidth * scale;
      const drawH = pageHeight * scale;
      const drawX = (pageWidth - drawW) / 2;
      const drawY = Math.max(bottomPadPt, pageHeight - headerH - gapPt - drawH);

      drawSourceFn(newPage, { x: drawX, y: drawY, width: drawW, height: drawH });
      newPage.drawImage(headerImg, {
        x: 0,
        y: pageHeight - headerH,
        width: pageWidth,
        height: headerH,
      });
    } else {
      // Page 2 onwards: Slim KSB Print-Safe Footer on BOTTOM
      const footerH = pageWidth * (footerImg.height / footerImg.width);
      const gapPt = 1.8 * ptPerMm;
      const topPadPt = 2 * ptPerMm;
      const availH = Math.max(40, pageHeight - footerH - gapPt - topPadPt);
      const scale = Math.min(1, availH / pageHeight);
      const drawW = pageWidth * scale;
      const drawH = pageHeight * scale;
      const drawX = (pageWidth - drawW) / 2;
      const drawY = footerH + gapPt + (availH - drawH) / 2;

      drawSourceFn(newPage, { x: drawX, y: drawY, width: drawW, height: drawH });
      newPage.drawImage(footerImg, {
        x: 0,
        y: 0,
        width: pageWidth,
        height: footerH,
      });
    }
  }

  // ── DECRYPT & RENDER VIA PDF.JS (HANDLES OWNER-ENCRYPTED & SIGNED INSURER PDFs) ──
  async function openWithPdfJs(originalBytes, password) {
    const params = { data: new Uint8Array(originalBytes) };
    if (password !== undefined) params.password = password;
    return await pdfjsLib.getDocument(params).promise;
  }

  async function stampViaPdfJsFallback(originalBytes, headerImg, footerImg, outDoc) {
    let pdf;
    let password;
    while (true) {
      try {
        pdf = await openWithPdfJs(originalBytes, password);
        break;
      } catch (err) {
        if (err && err.name === 'PasswordException') {
          const msg =
            err.code === 2
              ? 'Incorrect password. Please enter the PDF password to unlock this policy:'
              : 'This policy PDF requires a password to open. Please enter the PDF password:';
          const entered = window.prompt(msg);
          if (entered === null) {
            throw new Error('PASSWORD_CANCELLED');
          }
          password = entered;
        } else {
          throw err;
        }
      }
    }

    const totalPages = pdf.numPages;
    // Render each page crisply (~215 DPI) so small tables, ₹ symbols & QR codes stay sharp while keeping email size compact
    const renderScale = 2.8;

    for (let p = 1; p <= totalPages; p++) {
      setBusy(true, totalPages > 1 ? `Processing secured policy (Page ${p} of ${totalPages})...` : 'Unlocking & attaching KSB header...');
      const page = await pdf.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const hiVp = page.getViewport({ scale: renderScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(hiVp.width);
      canvas.height = Math.floor(hiVp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport: hiVp }).promise;

      // High-quality JPEG keeps crisp text & QR codes while keeping multi-page PDFs compact for WhatsApp/Gmail
      const jpgBytes = dataUrlToUint8Array(canvas.toDataURL('image/jpeg', 0.92));
      const embeddedImg = await outDoc.embedJpg(jpgBytes);

      drawPageWithBranding(
        outDoc,
        baseVp.width,
        baseVp.height,
        (targetPage, box) => targetPage.drawImage(embeddedImg, box),
        headerImg,
        footerImg,
        p - 1
      );
    }

    return totalPages;
  }

  // ── MAIN STAMPER: FAST VECTOR PATH FOR PLAIN PDFs + AUTO PDF.JS DECRYPT FOR SECURED INSURER PDFs ──
  async function attachKsbHeader(originalBytes) {
    if (!state.headerBytes) {
      state.headerBytes = base64ToUint8Array(window.KSB_DEFAULT_HEADER_PNG_B64);
    }
    if (!state.footerBytes && window.KSB_DEFAULT_FOOTER_PNG_B64) {
      state.footerBytes = base64ToUint8Array(window.KSB_DEFAULT_FOOTER_PNG_B64);
    }

    const outDoc = await PDFDocument.create();
    const headerImg = await outDoc.embedPng(state.headerBytes);
    const footerImg = state.footerBytes ? await outDoc.embedPng(state.footerBytes) : null;

    // 1. Try direct pure-vector embed ONLY for unencrypted PDFs
    let usedVectorPath = false;
    let pageCount = 0;

    try {
      const srcDoc = await PDFDocument.load(originalBytes); // throws cleanly if encrypted!
      const srcPages = srcDoc.getPages();
      pageCount = srcPages.length;

      for (let i = 0; i < srcPages.length; i++) {
        const srcPage = srcPages[i];
        const { width: origW, height: origH } = srcPage.getSize();
        const embedded = await outDoc.embedPage(srcPage);
        drawPageWithBranding(
          outDoc,
          origW,
          origH,
          (targetPage, box) => targetPage.drawPage(embedded, box),
          headerImg,
          footerImg,
          i
        );
      }
      usedVectorPath = true;
    } catch (_) {
      usedVectorPath = false;
    }

    // 2. Fallback to PDF.js decryption (handles owner-encrypted / digitally signed Indian insurer PDFs & password PDFs!)
    if (!usedVectorPath) {
      const freshOutDoc = await PDFDocument.create();
      const freshHeader = await freshOutDoc.embedPng(state.headerBytes);
      const freshFooter = state.footerBytes ? await freshOutDoc.embedPng(state.footerBytes) : null;
      pageCount = await stampViaPdfJsFallback(originalBytes, freshHeader, freshFooter, freshOutDoc);
      return {
        bytes: await freshOutDoc.save(),
        pageCount,
      };
    }

    return {
      bytes: await outDoc.save(),
      pageCount,
    };
  }

  // ── RENDER PREVIEW PAGE ──
  async function renderPreview(pageNum) {
    if (!state.outputBytes) return;
    const copy = new Uint8Array(state.outputBytes);
    const pdf = await pdfjsLib.getDocument({ data: copy }).promise;
    const safePage = Math.max(1, Math.min(pageNum, pdf.numPages));
    state.currentPage = safePage;

    const page = await pdf.getPage(safePage);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = (580 / baseVp.width) * dpr * 1.3;
    const vp = page.getViewport({ scale });

    const canvas = el.previewCanvas;
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    el.previewNav.classList.toggle('hidden', pdf.numPages <= 1);
    el.pageLabel.textContent = `Page ${safePage} of ${pdf.numPages}`;
    el.prevBtn.disabled = safePage <= 1;
    el.nextBtn.disabled = safePage >= pdf.numPages;
  }

  // ── AUTO-MAIL (SUPPORTS BOTH LOCAL SMTP SERVER & GITHUB PAGES GOOGLE SCRIPT WEBHOOK) ──
  function loadWebhookConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(WEBHOOK_STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        const configured = Boolean(saved.toEmail && saved.webhookUrl);
        return {
          configured,
          enabled: Boolean(saved.enabled) && configured,
          toEmail: saved.toEmail || 'theksb11@gmail.com',
          webhookUrl: saved.webhookUrl || '',
        };
      }
    } catch (_) {}
    return { configured: false, enabled: false, toEmail: 'theksb11@gmail.com', webhookUrl: '' };
  }

  function saveWebhookConfig(cfg) {
    try {
      localStorage.setItem(WEBHOOK_STORAGE_KEY, JSON.stringify({
        enabled: !!cfg.enabled,
        toEmail: cfg.toEmail,
        webhookUrl: cfg.webhookUrl,
      }));
    } catch (_) {}
  }

  async function loadMailConfig() {
    if (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') {
      try {
        const res = await fetch('/api/mail-config', { cache: 'no-store' });
        if (res.ok) {
          const cfg = await res.json();
          state.hasLocalServer = true;
          state.mailConfig = { ...state.mailConfig, ...cfg };
          updateMailBar();
          return;
        }
      } catch (_) {}
    }

    state.hasLocalServer = false;
    state.mailConfig = { ...state.mailConfig, ...loadWebhookConfig() };
    updateMailBar();
  }

  function updateMailBar() {
    const cfg = state.mailConfig;
    if (cfg.enabled && cfg.configured) {
      el.mailDot.className = 'dot on';
      el.mailLabel.textContent = `Auto-Mail ON → ${cfg.toEmail}`;
    } else if (cfg.configured) {
      el.mailDot.className = 'dot off';
      el.mailLabel.textContent = `Auto-Mail Paused (${cfg.toEmail})`;
    } else {
      el.mailDot.className = 'dot off';
      el.mailLabel.textContent = 'Auto-Mail: Not set up';
    }
  }

  async function autoSendEmail(pdfBytes, filename) {
    const cfg = state.mailConfig;
    if (!cfg.enabled || !cfg.configured) {
      setMailBanner('', '');
      return;
    }

    setMailBanner('sending', `Sending PDF to ${cfg.toEmail}...`);
    try {
      const pdfBase64 = uint8ArrayToBase64(pdfBytes);

      if (state.hasLocalServer) {
        const res = await fetch('/api/send-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename, pdfBase64 }),
        });
        const data = await res.json();
        if (data.ok) {
          setMailBanner('sent', `✓ Automatically emailed to ${data.toEmail}`);
        } else if (!data.skipped) {
          setMailBanner('error', `Auto-mail failed: ${data.error || 'Check Auto-Mail Settings'}`);
        }
      } else {
        const res = await fetch(cfg.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ toEmail: cfg.toEmail, filename, pdfBase64 }),
        });
        const data = await res.json();
        if (data.ok) {
          setMailBanner('sent', `✓ Automatically emailed to ${data.toEmail || cfg.toEmail}`);
        } else {
          setMailBanner('error', `Auto-mail failed: ${data.error || 'Check your Google Apps Script URL'}`);
        }
      }
    } catch (_) {
      setMailBanner('error', 'Auto-mail could not connect. Check Auto-Mail Settings.');
    }
  }

  // ── HANDLE PDF UPLOAD ──
  async function handleFile(file) {
    if (!file || (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf')) {
      alert('Please select a PDF file.');
      return;
    }

    setBusy(true, 'Attaching KSB header...');
    setMailBanner('', '');

    try {
      const buf = await file.arrayBuffer();
      const { bytes, pageCount } = await attachKsbHeader(new Uint8Array(buf));
      state.outputBytes = bytes;
      state.outputName = file.name.replace(/\.pdf$/i, '') + '_KSB.pdf';
      state.pageCount = pageCount;
      state.currentPage = 1;

      el.fileName.textContent = state.outputName;
      el.filePages.textContent =
        pageCount === 1
          ? '1 page · KSB header attached on top'
          : pageCount === 2
            ? '2 pages · Header on Page 1, Footer on Page 2'
            : `${pageCount} pages · Header on Page 1, Footer on Pages 2–${pageCount}`;

      el.uploadBox.classList.add('hidden');
      el.resultBox.classList.remove('hidden');

      await renderPreview(1);
      setBusy(false);

      autoSendEmail(bytes, state.outputName);
    } catch (err) {
      console.error(err);
      setBusy(false);
      if (err && err.message === 'PASSWORD_CANCELLED') return;
      alert('Could not process this PDF file. Please verify the file is a valid PDF.');
    }
  }

  function downloadPdf() {
    if (!state.outputBytes) return;
    const blob = new Blob([state.outputBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = state.outputName || 'Policy_KSB.pdf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function resetToUpload() {
    state.outputBytes = null;
    state.outputName = '';
    el.resultBox.classList.add('hidden');
    el.uploadBox.classList.remove('hidden');
    setMailBanner('', '');
  }

  // ── MODAL EVENTS ──
  function openModal() {
    const c = state.mailConfig;
    el.webhookFields.classList.toggle('hidden', state.hasLocalServer);
    el.smtpFields.classList.toggle('hidden', !state.hasLocalServer);

    el.mailEnabled.checked = c.configured ? !!c.enabled : true;
    el.toEmail.value = c.toEmail || 'theksb11@gmail.com';

    if (state.hasLocalServer) {
      el.smtpUser.value = c.smtpUser || '';
      el.smtpPass.value = '';
      el.smtpPass.placeholder = c.hasPassword ? 'Saved (leave blank to keep current)' : 'xxxx xxxx xxxx xxxx';
      el.smtpHost.value = c.smtpHost || 'smtp.gmail.com';
      el.smtpPort.value = c.smtpPort || 465;
    } else {
      el.webhookUrl.value = c.webhookUrl || '';
    }

    setModalMsg('', '');
    el.mailModal.classList.remove('hidden');
  }

  function closeModal() {
    el.mailModal.classList.add('hidden');
  }

  async function saveMailConfig(sendTest) {
    const toEmail = el.toEmail.value.trim();
    const enabled = el.mailEnabled.checked;
    if (!toEmail) {
      setModalMsg('err', 'Please enter your recipient email ID.');
      return;
    }

    el.saveMailBtn.disabled = true;
    el.testMailBtn.disabled = true;

    try {
      if (state.hasLocalServer) {
        const payload = {
          enabled,
          toEmail,
          smtpUser: el.smtpUser.value.trim(),
          smtpPass: el.smtpPass.value.trim(),
          smtpHost: el.smtpHost.value.trim() || 'smtp.gmail.com',
          smtpPort: parseInt(el.smtpPort.value, 10) || 465,
        };
        if (!payload.smtpUser) {
          setModalMsg('err', 'Please enter your sender Gmail / SMTP email.');
          return;
        }
        if (!payload.smtpPass && !state.mailConfig.hasPassword) {
          setModalMsg('err', 'Please enter your 16-character Gmail App Password.');
          return;
        }
        setModalMsg('ok', sendTest ? 'Sending test email...' : 'Saving settings...');
        const endpoint = sendTest ? '/api/test-email' : '/api/mail-config';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.ok) {
          state.mailConfig = { ...state.mailConfig, ...data.config };
          updateMailBar();
          setModalMsg('ok', sendTest ? `✓ ${data.message}` : '✓ Auto-Mail settings saved!');
          if (!sendTest) setTimeout(closeModal, 700);
        } else {
          setModalMsg('err', data.error || 'Could not save settings.');
        }
      } else {
        const webhookUrl = el.webhookUrl.value.trim();
        if (enabled && !webhookUrl) {
          setModalMsg('err', 'Please paste your Google Apps Script Web App URL (click "Copy Google Script" below for the 30-second setup).');
          return;
        }
        if (sendTest) {
          setModalMsg('ok', 'Sending test email via Google Apps Script...');
          const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ test: true, toEmail }),
          });
          const data = await res.json();
          if (!data.ok) {
            setModalMsg('err', data.error || 'Test email failed. Ensure Web App access is set to "Anyone".');
            return;
          }
        }
        const configured = Boolean(toEmail && webhookUrl);
        state.mailConfig = { ...state.mailConfig, configured, enabled: enabled && configured, toEmail, webhookUrl };
        saveWebhookConfig(state.mailConfig);
        updateMailBar();
        setModalMsg('ok', sendTest ? `✓ Test email sent to ${toEmail}!` : '✓ Auto-Mail settings saved!');
        if (!sendTest) setTimeout(closeModal, 700);
      }
    } catch (_) {
      setModalMsg('err', state.hasLocalServer
        ? 'Could not reach the local mail server.'
        : 'Could not reach your Google Apps Script URL. Make sure it ends with /exec and access is set to "Anyone".');
    } finally {
      el.saveMailBtn.disabled = false;
      el.testMailBtn.disabled = false;
    }
  }

  // ── WIRE EVENTS ──
  el.uploadBtn.addEventListener('click', (e) => { e.stopPropagation(); el.fileInput.click(); });
  el.uploadBox.addEventListener('click', () => el.fileInput.click());
  el.uploadBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
  });
  el.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      handleFile(e.target.files[0]);
      e.target.value = '';
    }
  });

  el.uploadBox.addEventListener('dragover', (e) => { e.preventDefault(); el.uploadBox.classList.add('drag-over'); });
  el.uploadBox.addEventListener('dragleave', () => el.uploadBox.classList.remove('drag-over'));
  el.uploadBox.addEventListener('drop', (e) => {
    e.preventDefault();
    el.uploadBox.classList.remove('drag-over');
    if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
  });

  el.downloadBtn.addEventListener('click', downloadPdf);
  el.uploadAnotherBtn.addEventListener('click', resetToUpload);
  el.prevBtn.addEventListener('click', () => renderPreview(state.currentPage - 1));
  el.nextBtn.addEventListener('click', () => renderPreview(state.currentPage + 1));

  el.openMailSettingsBtn.addEventListener('click', openModal);
  el.closeModalBtn.addEventListener('click', closeModal);
  el.mailModal.addEventListener('click', (e) => { if (e.target === el.mailModal) closeModal(); });
  el.mailForm.addEventListener('submit', (e) => { e.preventDefault(); saveMailConfig(false); });
  el.testMailBtn.addEventListener('click', () => saveMailConfig(true));

  if (el.copyScriptBtn) {
    el.copyScriptBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
        setModalMsg('ok', '✓ Copied! Paste into script.google.com → Deploy → New deployment → Web app (Access: Anyone), then paste the /exec URL above.');
      } catch (_) {
        setModalMsg('ok', 'Open google-apps-script/Code.gs in your repository and copy it into script.google.com.');
      }
    });
  }

  loadMailConfig();
})();
