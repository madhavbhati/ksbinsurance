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
        'Mail Connected — The KSB Insurance Hub™',
        'Your KSB Policy Header web app is connected!\\n\\nPolicies will be emailed to this address whenever you click Send Mail.',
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
    originalBytes: null,
    cachedSource: null,  // { mode: 'vector', bytes } | { mode: 'raster', pages: [{ width, height, jpgBytes }] }
    outputBytes: null,
    outputName: '',
    pageCount: 1,
    headerPage: 1,       // 1-indexed page number that receives the full KSB top header (others get KSB bottom footer)
    headerBytes: null,
    footerBytes: null,
    hasLocalServer: false,
    renderId: 0,
    mailConfig: {
      configured: false,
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
    shareBtn: document.getElementById('shareBtn'),
    printBtn: document.getElementById('printBtn'),
    sendMailBtn: document.getElementById('sendMailBtn'),
    mailBanner: document.getElementById('mailBanner'),
    headerPicker: document.getElementById('headerPicker'),
    pickerPills: document.getElementById('pickerPills'),
    previewScroll: document.getElementById('previewScroll'),
    pagesStack: document.getElementById('pagesStack'),
    busyOverlay: document.getElementById('busyOverlay'),
    busyText: document.getElementById('busyText'),
    mailDot: document.getElementById('mailDot'),
    mailLabel: document.getElementById('mailLabel'),
    openMailSettingsBtn: document.getElementById('openMailSettingsBtn'),
    mailModal: document.getElementById('mailModal'),
    closeModalBtn: document.getElementById('closeModalBtn'),
    mailForm: document.getElementById('mailForm'),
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
    installAppBtn: document.getElementById('installAppBtn'),
    installModal: document.getElementById('installModal'),
    installGuideBody: document.getElementById('installGuideBody'),
    closeInstallModalBtn: document.getElementById('closeInstallModalBtn'),
    doneInstallModalBtn: document.getElementById('doneInstallModalBtn'),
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

  // ── BRANDING PLACEMENT (CHOSEN PAGE = TOP HEADER, ALL OTHER PAGES = BOTTOM FOOTER) ──
  function drawPageWithBranding(outDoc, pageWidth, pageHeight, drawSourceFn, headerImg, footerImg, isHeaderPage) {
    const ptPerMm = 72 / 25.4;
    const newPage = outDoc.addPage([pageWidth, pageHeight]);
    newPage.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: rgb(1, 1, 1) });

    if (isHeaderPage || !footerImg) {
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

  // ── DECODE ONCE & CACHE (SUPPORTS PLAIN, OWNER-ENCRYPTED & PASSWORD PDFs) ──
  async function openWithPdfJs(originalBytes, password) {
    const params = { data: new Uint8Array(originalBytes) };
    if (password !== undefined) params.password = password;
    return await pdfjsLib.getDocument(params).promise;
  }

  async function prepareSource(originalBytes) {
    // 1. Check if unencrypted & directly vector-embeddable via pdf-lib
    try {
      const probeDoc = await PDFDocument.load(originalBytes);
      const pages = probeDoc.getPages();
      // Dry-run embed test on page 0 so unusual PDF structures fall back cleanly
      const testOut = await PDFDocument.create();
      await testOut.embedPage(pages[0]);
      return { mode: 'vector', bytes: originalBytes, pageCount: pages.length };
    } catch (_) {
      // Encrypted / owner-locked / signed insurer PDF → decrypt cleanly via PDF.js
    }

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
          if (entered === null) throw new Error('PASSWORD_CANCELLED');
          password = entered;
        } else {
          throw err;
        }
      }
    }

    const pages = [];
    const renderScale = 3.0; // crisp ~216 DPI print quality
    for (let p = 1; p <= pdf.numPages; p++) {
      setBusy(true, pdf.numPages > 1 ? `Unlocking secured policy (Page ${p} of ${pdf.numPages})...` : 'Unlocking & attaching KSB header...');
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

      const jpgBytes = dataUrlToUint8Array(canvas.toDataURL('image/jpeg', 0.93));
      pages.push({ width: baseVp.width, height: baseVp.height, jpgBytes });
    }

    return { mode: 'raster', pages, pageCount: pages.length };
  }

  // ── BUILD OUTPUT PDF FOR THE SELECTED HEADER PAGE (INSTANT RE-STAMPING) ──
  async function buildBrandedPdf(headerPageNum) {
    if (!state.headerBytes) {
      state.headerBytes = base64ToUint8Array(window.KSB_DEFAULT_HEADER_PNG_B64);
    }
    if (!state.footerBytes && window.KSB_DEFAULT_FOOTER_PNG_B64) {
      state.footerBytes = base64ToUint8Array(window.KSB_DEFAULT_FOOTER_PNG_B64);
    }

    const src = state.cachedSource;
    const outDoc = await PDFDocument.create();
    const headerImg = await outDoc.embedPng(state.headerBytes);
    const footerImg = state.footerBytes ? await outDoc.embedPng(state.footerBytes) : null;

    if (src.mode === 'vector') {
      const srcDoc = await PDFDocument.load(src.bytes);
      const srcPages = srcDoc.getPages();
      for (let i = 0; i < srcPages.length; i++) {
        const { width, height } = srcPages[i].getSize();
        const embedded = await outDoc.embedPage(srcPages[i]);
        drawPageWithBranding(
          outDoc,
          width,
          height,
          (pg, box) => pg.drawPage(embedded, box),
          headerImg,
          footerImg,
          i + 1 === headerPageNum
        );
      }
    } else {
      for (let i = 0; i < src.pages.length; i++) {
        const pgInfo = src.pages[i];
        const embeddedImg = await outDoc.embedJpg(pgInfo.jpgBytes);
        drawPageWithBranding(
          outDoc,
          pgInfo.width,
          pgInfo.height,
          (pg, box) => pg.drawImage(embeddedImg, box),
          headerImg,
          footerImg,
          i + 1 === headerPageNum
        );
      }
    }

    return await outDoc.save();
  }

  // ── RENDER ALL PAGES VERTICALLY (SMOOTH SCROLLABLE VIEW AT CRISP HIGH-DPI) ──
  async function renderAllPagesScrollable(scrollToPage = null) {
    if (!state.outputBytes) return;
    const myRenderId = ++state.renderId;

    const copy = new Uint8Array(state.outputBytes);
    const pdf = await pdfjsLib.getDocument({ data: copy }).promise;
    if (myRenderId !== state.renderId) return;

    el.pagesStack.innerHTML = '';

    // Ensure ultra-sharp preview even on non-Retina 1x office monitors
    const dpr = Math.max(window.devicePixelRatio || 1, 2);
    const containerW = Math.min(680, Math.max(320, el.previewScroll.clientWidth - 28));

    for (let p = 1; p <= pdf.numPages; p++) {
      if (myRenderId !== state.renderId) return;
      const page = await pdf.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = (containerW / baseVp.width) * dpr * 1.25;
      const vp = page.getViewport({ scale });

      const card = document.createElement('div');
      card.className = 'page-card';
      card.dataset.page = String(p);

      const isHdr = p === state.headerPage;
      const caption = document.createElement('div');
      caption.className = 'page-caption';

      const leftSpan = document.createElement('span');
      leftSpan.textContent = `Page ${p} of ${pdf.numPages}`;
      caption.appendChild(leftSpan);

      if (isHdr) {
        const badge = document.createElement('span');
        badge.className = 'page-tag is-header';
        badge.textContent = 'KSB Header';
        caption.appendChild(badge);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'page-tag-btn';
        btn.textContent = 'KSB Footer · Put Header Here';
        btn.addEventListener('click', () => switchHeaderPage(p));
        caption.appendChild(btn);
      }

      const holder = document.createElement('div');
      holder.className = 'canvas-holder';

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (myRenderId !== state.renderId) return;

      holder.appendChild(canvas);
      card.appendChild(caption);
      card.appendChild(holder);
      el.pagesStack.appendChild(card);
    }

    if (scrollToPage) {
      const target = el.pagesStack.querySelector(`.page-card[data-page="${scrollToPage}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // ── HEADER PAGE PICKER UI ──
  function renderHeaderPicker() {
    if (state.pageCount <= 1) {
      el.headerPicker.classList.add('hidden');
      return;
    }
    el.headerPicker.classList.remove('hidden');
    el.pickerPills.innerHTML = '';

    for (let p = 1; p <= state.pageCount; p++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn' + (p === state.headerPage ? ' active' : '');
      btn.textContent = `Page ${p}`;
      btn.addEventListener('click', () => switchHeaderPage(p));
      el.pickerPills.appendChild(btn);
    }
  }

  function updateSummaryLine() {
    if (state.pageCount === 1) {
      el.filePages.textContent = '1 page · KSB header on Page 1';
    } else {
      el.filePages.textContent = `${state.pageCount} pages · KSB Header on Page ${state.headerPage}, Footer on other pages`;
    }
  }

  async function switchHeaderPage(pageNum) {
    if (!state.cachedSource || pageNum === state.headerPage) return;
    state.headerPage = pageNum;
    setMailBanner('', '');
    setBusy(true, `Moving KSB header to Page ${pageNum}...`);
    try {
      state.outputBytes = await buildBrandedPdf(state.headerPage);
      renderHeaderPicker();
      updateSummaryLine();
      await renderAllPagesScrollable(pageNum);
    } catch (err) {
      console.error(err);
      alert('Could not update header page.');
    } finally {
      setBusy(false);
    }
  }

  // ── DIRECT PRINT ──
  let activePrintIframe = null;
  let activePrintUrl = null;

  function printPdf() {
    if (!state.outputBytes) return;
    const blob = new Blob([state.outputBytes], { type: 'application/pdf' });
    if (activePrintUrl) URL.revokeObjectURL(activePrintUrl);
    activePrintUrl = URL.createObjectURL(blob);

    // On iOS/mobile browsers where hidden PDF iframe print isn't supported, open PDF tab directly
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (isMobile) {
      window.open(activePrintUrl, '_blank');
      return;
    }

    if (activePrintIframe) activePrintIframe.remove();
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.src = activePrintUrl;

    iframe.onload = () => {
      setTimeout(() => {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch (_) {
          window.open(activePrintUrl, '_blank');
        }
      }, 250);
    };

    document.body.appendChild(iframe);
    activePrintIframe = iframe;
  }

  // ── MANUAL CLICK-TO-MAIL (ONLY WHEN USER CLICKS "SEND MAIL") ──
  function loadWebhookConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(WEBHOOK_STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        const configured = Boolean(saved.toEmail && saved.webhookUrl);
        return {
          configured,
          toEmail: saved.toEmail || 'theksb11@gmail.com',
          webhookUrl: saved.webhookUrl || '',
        };
      }
    } catch (_) {}
    return { configured: false, toEmail: 'theksb11@gmail.com', webhookUrl: '' };
  }

  function saveWebhookConfig(cfg) {
    try {
      localStorage.setItem(WEBHOOK_STORAGE_KEY, JSON.stringify({
        enabled: true,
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
    if (cfg.configured) {
      el.mailDot.className = 'dot on';
      el.mailLabel.textContent = `Mail ready → ${cfg.toEmail}`;
    } else {
      el.mailDot.className = 'dot off';
      el.mailLabel.textContent = 'Mail: Not set up';
    }
  }

  async function sendMailNow() {
    if (!state.outputBytes) return;
    const cfg = state.mailConfig;
    if (!cfg.configured) {
      openModal();
      setModalMsg('err', 'Please save your Google Apps Script URL first, then click Send Mail.');
      return;
    }

    el.sendMailBtn.disabled = true;
    setMailBanner('sending', `Sending ${state.outputName} to ${cfg.toEmail}...`);
    try {
      const pdfBase64 = uint8ArrayToBase64(state.outputBytes);

      if (state.hasLocalServer) {
        const res = await fetch('/api/send-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: state.outputName, pdfBase64, force: true }),
        });
        const data = await res.json();
        if (data.ok) {
          setMailBanner('sent', `✓ Mailed to ${data.toEmail}`);
        } else {
          setMailBanner('error', `Mail failed: ${data.error || 'Check Mail Settings'}`);
        }
      } else {
        const res = await fetch(cfg.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ toEmail: cfg.toEmail, filename: state.outputName, pdfBase64 }),
        });
        const data = await res.json();
        if (data.ok) {
          setMailBanner('sent', `✓ Mailed to ${data.toEmail || cfg.toEmail}`);
        } else {
          setMailBanner('error', `Mail failed: ${data.error || 'Check your Google Apps Script URL'}`);
        }
      }
    } catch (_) {
      setMailBanner('error', 'Could not send mail. Check Mail Settings and ensure Script access is set to "Anyone".');
    } finally {
      el.sendMailBtn.disabled = false;
    }
  }

  // ── HANDLE PDF UPLOAD (NO AUTO-MAIL ON UPLOAD!) ──
  async function handleFile(file) {
    if (!file || (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf')) {
      alert('Please select a PDF file.');
      return;
    }

    setBusy(true, 'Attaching KSB header...');
    setMailBanner('', '');

    try {
      const buf = await file.arrayBuffer();
      const rawBytes = new Uint8Array(buf);
      state.originalBytes = rawBytes;
      state.cachedSource = await prepareSource(rawBytes);
      state.pageCount = state.cachedSource.pageCount;
      state.headerPage = 1;
      state.outputName = file.name.replace(/\.pdf$/i, '') + '_KSB.pdf';

      setBusy(true, 'Building branded PDF...');
      state.outputBytes = await buildBrandedPdf(state.headerPage);

      el.fileName.textContent = state.outputName;
      updateSummaryLine();
      renderHeaderPicker();

      el.uploadBox.classList.add('hidden');
      el.resultBox.classList.remove('hidden');

      await renderAllPagesScrollable();
      el.previewScroll.scrollTop = 0;
      setBusy(false);
    } catch (err) {
      console.error(err);
      setBusy(false);
      if (err && err.message === 'PASSWORD_CANCELLED') return;
      alert('Could not process this PDF file. Please verify it is a valid PDF.');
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

  async function sharePdf() {
    if (!state.outputBytes) return;
    const filename = state.outputName || 'Policy_KSB.pdf';
    const pdfFile = new File([state.outputBytes], filename, { type: 'application/pdf' });

    if (navigator.share) {
      try {
        if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            title: filename,
            text: 'Please find your insurance policy attached. For Renewal Contact: 9811157973 (The KSB Insurance Hub™).',
            files: [pdfFile],
          });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    downloadPdf();
    setMailBanner('sent', `Saved ${filename} — share it directly via WhatsApp or your preferred app.`);
  }

  function resetToUpload() {
    state.originalBytes = null;
    state.cachedSource = null;
    state.outputBytes = null;
    state.outputName = '';
    state.headerPage = 1;
    el.pagesStack.innerHTML = '';
    el.resultBox.classList.add('hidden');
    el.uploadBox.classList.remove('hidden');
    setMailBanner('', '');
  }

  // ── MODAL EVENTS ──
  function openModal() {
    const c = state.mailConfig;
    el.webhookFields.classList.toggle('hidden', state.hasLocalServer);
    el.smtpFields.classList.toggle('hidden', !state.hasLocalServer);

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
    if (!toEmail) {
      setModalMsg('err', 'Please enter your recipient email ID.');
      return;
    }

    el.saveMailBtn.disabled = true;
    el.testMailBtn.disabled = true;

    try {
      if (state.hasLocalServer) {
        const payload = {
          enabled: true,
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
          setModalMsg('ok', sendTest ? `✓ ${data.message}` : '✓ Mail settings saved!');
          if (!sendTest) setTimeout(closeModal, 700);
        } else {
          setModalMsg('err', data.error || 'Could not save settings.');
        }
      } else {
        const webhookUrl = el.webhookUrl.value.trim();
        if (!webhookUrl) {
          setModalMsg('err', 'Please paste your Google Apps Script Web App URL.');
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
        state.mailConfig = { ...state.mailConfig, configured, toEmail, webhookUrl };
        saveWebhookConfig(state.mailConfig);
        updateMailBar();
        setModalMsg('ok', sendTest ? `✓ Test email sent to ${toEmail}!` : '✓ Mail settings saved!');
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
  el.shareBtn.addEventListener('click', sharePdf);
  el.printBtn.addEventListener('click', printPdf);
  el.sendMailBtn.addEventListener('click', sendMailNow);
  el.uploadAnotherBtn.addEventListener('click', resetToUpload);

  el.openMailSettingsBtn.addEventListener('click', openModal);
  el.closeModalBtn.addEventListener('click', closeModal);
  el.mailModal.addEventListener('click', (e) => { if (e.target === el.mailModal) closeModal(); });
  el.mailForm.addEventListener('submit', (e) => { e.preventDefault(); saveMailConfig(false); });
  el.testMailBtn.addEventListener('click', () => saveMailConfig(true));

  if (el.copyScriptBtn) {
    el.copyScriptBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
        setModalMsg('ok', '✓ Copied! Paste into script.google.com → Deploy → Web app (Access: Anyone), then paste the /exec URL above.');
      } catch (_) {
        setModalMsg('ok', 'Open google-apps-script/Code.gs in your repository and copy it into script.google.com.');
      }
    });
  }

  // ── PWA INSTALL APP + SERVICE WORKER ──
  let deferredInstallPrompt = null;

  function isRunningStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function updateInstallButtonVisibility() {
    if (!el.installAppBtn) return;
    if (isRunningStandalone()) {
      el.installAppBtn.classList.add('hidden');
    } else {
      el.installAppBtn.classList.remove('hidden');
    }
  }

  function showInstallGuideModal() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isAndroid = /Android/i.test(ua);

    if (isIOS) {
      el.installGuideBody.innerHTML = `
        <div class="install-step"><span class="step-num">1</span><div>Open this page in <strong>Safari</strong> and tap the <strong>Share</strong> icon (square with upward arrow) at the bottom bar.</div></div>
        <div class="install-step"><span class="step-num">2</span><div>Scroll down and tap <strong>Add to Home Screen</strong>.</div></div>
        <div class="install-step"><span class="step-num">3</span><div>Tap <strong>Add</strong> — the <strong>KSB Policy</strong> app icon will appear right on your iPhone Home Screen!</div></div>
      `;
    } else if (isAndroid) {
      el.installGuideBody.innerHTML = `
        <div class="install-step"><span class="step-num">1</span><div>Tap the <strong>⋮</strong> menu button at the top-right corner of Chrome.</div></div>
        <div class="install-step"><span class="step-num">2</span><div>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</div></div>
        <div class="install-step"><span class="step-num">3</span><div>Confirm <strong>Install</strong> — the <strong>KSB Policy</strong> app icon will be saved directly to your phone!</div></div>
      `;
    } else {
      el.installGuideBody.innerHTML = `
        <div class="install-step"><span class="step-num">1</span><div>In <strong>Chrome</strong> or <strong>Edge</strong>, click the <strong>Install icon</strong> in the right side of the address bar (or open menu <strong>⋮ → Cast, save, and share → Install page as app</strong>).</div></div>
        <div class="install-step"><span class="step-num">2</span><div>On your phone, open <strong>madhavbhati.github.io/ksbinsurance</strong> and tap <strong>Install App</strong> to save it straight to your Home Screen!</div></div>
      `;
    }
    el.installModal.classList.remove('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallButtonVisibility();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (el.installAppBtn) el.installAppBtn.classList.add('hidden');
  });

  if (el.installAppBtn) {
    el.installAppBtn.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          deferredInstallPrompt = null;
          el.installAppBtn.classList.add('hidden');
        }
      } else {
        showInstallGuideModal();
      }
    });
  }

  if (el.closeInstallModalBtn) el.closeInstallModalBtn.addEventListener('click', () => el.installModal.classList.add('hidden'));
  if (el.doneInstallModalBtn) el.doneInstallModalBtn.addEventListener('click', () => el.installModal.classList.add('hidden'));
  if (el.installModal) {
    el.installModal.addEventListener('click', (e) => {
      if (e.target === el.installModal) el.installModal.classList.add('hidden');
    });
  }

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // ── HANDLE PDF SHARED FROM PHONE SHARE SHEET (?shared=1) OR "OPEN WITH" ──
  async function consumeSharedPdfIfPresent() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('shared') === '1' && 'caches' in window) {
      try {
        const cache = await caches.open('ksb-shared-pdf-v1');
        const dirUrl = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
        const sharedKey = new URL('./__shared_pdf__', dirUrl).href;
        const match = await cache.match(sharedKey);
        if (match) {
          const blob = await match.blob();
          const rawName = match.headers.get('X-File-Name');
          const fileName = rawName ? decodeURIComponent(rawName) : 'Shared_Policy.pdf';
          await cache.delete(sharedKey);
          if (window.history && window.history.replaceState) {
            window.history.replaceState({}, document.title, dirUrl);
          }
          const sharedFile = new File([blob], fileName, { type: 'application/pdf' });
          await handleFile(sharedFile);
          return;
        }
      } catch (err) {
        console.error('Shared PDF load failed:', err);
      }
    }

    // Desktop / ChromeOS / Android "Open with KSB Policy" file_handlers support
    if ('launchQueue' in window && window.launchQueue) {
      window.launchQueue.setConsumer(async (launchParams) => {
        if (!launchParams || !launchParams.files || !launchParams.files.length) return;
        try {
          const file = await launchParams.files[0].getFile();
          if (file) await handleFile(file);
        } catch (err) {
          console.error('File launch handler failed:', err);
        }
      });
    }
  }

  updateInstallButtonVisibility();
  loadMailConfig();
  consumeSharedPdfIfPresent();
})();
